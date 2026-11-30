import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createCommandHandler,InMemoryEventStore,replay,balances,VoiceActionEngine,logVersion,type EventStore,type Context} from '@splitvoice/shared/server';
import {executeConfirmed,interpret,prototypeRequest,prototypeActions} from '../src/prototype.ts';
import {defaultConfig} from '../src/config.ts';
import {HttpIntentProvider} from '../src/providers.ts';
import {createProxy} from '../src/server.ts';
const at='2026-11-28T10:00:00.000Z';
const runtime={now:()=>at,id:(key:string)=>`sv:${key}`,key:()=>crypto.randomUUID()};
const plan=(action:string,params:unknown)=>({schemaVersion:1,actions:[{id:'a',dependsOn:[],action:{action,params}}],missingFields:[],requiresClarification:false,clarification:null});
test('real local HTTP interpretation and execution communicate without a second database (provider fixtures)',async()=>{
 let calls=0;const app=createProxy(async()=>{calls++;return Response.json({choices:[{message:{content:JSON.stringify(calls===1?{text:'Create a group called Demo.',requiresClarification:false,reason:null}:plan('CREATE_GROUP',{name:'Demo'}))}}]});},{GROQ_API_KEY:'test-only-not-real'});
 await new Promise<void>(r=>app.server.listen(0,'127.0.0.1',r));const address=app.server.address();assert(address&&typeof address==='object');const url=`http://127.0.0.1:${address.port}`,origin='http://127.0.0.1:5173';
 try{
  const session=await fetch(`${url}/api/session`,{method:'POST',headers:{origin}}),cookie=session.headers.get('set-cookie')!.split(';')[0]!,info=await session.json() as {csrf:string};const headers={origin,cookie,'x-splitvoice-csrf':info.csrf,'content-type':'application/json'};
  const response=await fetch(`${url}/api/interpret`,{method:'POST',headers,body:JSON.stringify({transcript:'Create a group called Demo.',context:{currentUser:'You'}})});assert.equal(response.status,200);const result=await response.json() as {normalizedInstruction:string};assert.equal(result.normalizedInstruction,'Create a group called Demo.');assert.equal(calls,2);
  const command={type:'Workflow',source:'ui',actor:'device',idempotencyKey:'workflow',commands:[{type:'CreateGroup',source:'ui',actor:'device',idempotencyKey:'workflow:part:0',name:'Demo'}]},input={command,events:[],options:{expectedVersion:0,expectedLog:'[]'},confirmed:true};
  assert.equal((await fetch(`${url}/api/execute`,{method:'POST',headers,body:JSON.stringify({...input,confirmed:false})})).status,400);
  const executed=await fetch(`${url}/api/execute`,{method:'POST',headers,body:JSON.stringify(input)});assert.equal(executed.status,200);const receipt=await executed.json() as {result:{ok:boolean;events:unknown[]}};assert(receipt.result.ok);assert(receipt.result.events.length);assert.equal(calls,2);
  const duplicate=await fetch(`${url}/api/execute`,{method:'POST',headers,body:JSON.stringify({...input,events:receipt.result.events})});assert.equal(duplicate.status,200);
 }finally{app.server.closeAllConnections();await new Promise<void>(r=>app.server.close(()=>r()));}
});
test('prototype exposes only implemented actions and matching schema variants',()=>{
 const request=prototypeRequest('Dinner',{}),raw=JSON.stringify(request.schema);assert(request.actions.length>15);assert(request.actions.every(a=>prototypeActions.has(a.id)));assert(!raw.includes('GENERATE_PAYMENT_LINK'));assert(!raw.includes('READ_ALOUD'));
});
test('real provider transport performs English normalization then classification and validates output (HTTP fixtures only)',async()=>{
 const calls:{url:string;body:Record<string,unknown>}[]=[],responses=[{text:'I paid 1200 for dinner yesterday, split among everyone.',requiresClarification:false,reason:null},plan('CREATE_EXPENSE',{title:'dinner',payers:[{member:'SELF',amount:'1200'}],split:'equal',date:'yesterday'})];
 const result=await interpret('Nethu dinner ku naan 1200 pay pannen, ellarukum split pannu.',{currentUser:'You'},defaultConfig().intent,'test-only-key',async(url,init)=>{calls.push({url:String(url),body:JSON.parse(String(init?.body))});return Response.json({choices:[{message:{content:JSON.stringify(responses.shift())}}]});},new AbortController().signal);
 assert.equal(calls.length,2);assert(calls.every(c=>c.url==='https://api.groq.com/openai/v1/chat/completions'));assert.equal(result.normalizedInstruction,'I paid 1200 for dinner yesterday, split among everyone.');assert.equal((result.raw as {actions:unknown[]}).actions.length,1);
 const bad=new HttpIntentProvider(defaultConfig().intent,'test',async()=>Response.json({choices:[{message:{content:JSON.stringify({text:'I paid 1500 for dinner.',requiresClarification:false,reason:null})}}]}));await assert.rejects(()=>bad.normalize('I paid 1200 for dinner',{}),{code:'normalization-changed-amount'});
});
test('backend execution receipts preserve the dinner/repayment/undo scenario, idempotency and replay',async()=>{
 let local=new InMemoryEventStore(createCommandHandler(runtime));
 for(const command of [{type:'CreateGroup',name:'Friends',idempotencyKey:'group'},{type:'AddMember',groupId:'sv:group:group',name:'You',idempotencyKey:'you'},{type:'AddMember',groupId:'sv:group:group',name:'Rahul',idempotencyKey:'rahul'},{type:'AddMember',groupId:'sv:group:group',name:'Arun',idempotencyKey:'arun'}]){
  const result=local.execute({...command,actor:'device',source:'ui'});assert(result.ok,JSON.stringify(result));
 }
 const group=Object.values(replay(local.read()).groups)[0]!;const actor=group.members.find(m=>m.name==='You')!.id;
 const context=async():Promise<Context>=>({actor,groupId:group.id,state:replay(local.read()),events:local.read(),versions:{[group.id]:logVersion(local.read(),group.id)},now:at,timeZone:'Asia/Kolkata',locale:'en',currency:'INR'});
 const store:EventStore={read:()=>local.read(),version:id=>local.version(id),exportJson:()=>local.exportJson(),importJson:(j,o)=>local.importJson(j,o),execute:(command,options)=>{
  const receipt=executeConfirmed({command,options,events:local.read(),confirmed:true});assert(receipt.result.ok);const next=new InMemoryEventStore(()=>receipt.result,local.read()),saved=next.execute(command,options);local=next;return saved;
 }};
 const engine=new VoiceActionEngine(store,runtime,context,async()=>{},()=>({selfName:'You',previewFirst:true,instantLimit:'1000',groupAliases:{}}));engine.sync(group.id,actor);
 const execute=async(action:string,params:unknown,text:string)=>{const result=await engine.preview(plan(action,params),text);assert.equal(result.status,'preview',JSON.stringify(result));const token=result.preview!.token;const saved=await engine.confirm(token);assert.equal(saved.status,'completed');const count=local.read().length;await engine.confirm(token);assert.equal(local.read().length,count);};
 await execute('CREATE_EXPENSE',{title:'dinner',payers:[{member:'SELF',amount:'1200'}],split:'equal'},'I paid 1200 for dinner, split among everyone.');assert.equal(balances(replay(local.read()),group.id)[actor],80000);
 await execute('UPDATE_EXPENSE',{expense:'dinner',changes:{total:'1500'}},'Change dinner to 1500.');assert.equal(balances(replay(local.read()),group.id)[actor],100000);
 await execute('RECORD_SETTLEMENT',{from:'Rahul',to:'SELF',amount:'200'},'Rahul paid me back 200.');const current=balances(replay(local.read()),group.id);assert.equal(current[actor],80000);assert.equal(current[group.members.find(m=>m.name==='Rahul')!.id],-30000);assert.equal(current[group.members.find(m=>m.name==='Arun')!.id],-50000);
 const query=await engine.preview(plan('GET_MY_BALANCE',{}),'How much does everyone owe me?');assert.equal(query.status,'completed');
 await execute('UNDO_LAST_ACTION',{},'Undo the last repayment.');assert.equal(balances(replay(local.read()),group.id)[actor],100000);
 const json=local.exportJson(),restored=new InMemoryEventStore(createCommandHandler(runtime));assert(restored.importJson(json,{confirmReplace:true}).ok);assert.deepEqual(balances(replay(restored.read()),group.id),balances(replay(local.read()),group.id));
 const before=local.exportJson(),cancel=await engine.preview(plan('CREATE_EXPENSE',{title:'taxi',payers:[{member:'SELF',amount:'900'}],split:'equal'}),'I paid 900 for taxi, split among everyone.');assert.equal(cancel.status,'preview');engine.cancel();assert.equal((await engine.confirm(cancel.preview!.token)).status,'cancelled');assert.equal(local.exportJson(),before);
 assert.throws(()=>executeConfirmed({events:[],confirmed:false}),{code:'confirmation-required'});
});
