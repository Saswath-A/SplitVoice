import 'fake-indexeddb/auto';
import { afterEach,describe,it,expect,vi } from 'vitest';
import { Dexie } from 'dexie';
import { VoiceActionEngine,createCommandHandler,InMemoryEventStore,DexieEventStore,replay,balances,logVersion,parseIntent,intentRequest,candidates,resolveDate,type Context,type EventStore,type IntentPlan } from '../src/index.js';
let seq=0;const stores:DexieEventStore[]=[];
afterEach(async()=>{const active=stores.splice(0);for(const s of active)s.close();for(const name of new Set(active.map(s=>s.db.name)))await Dexie.delete(name);});
const rt=()=>({key:()=>`voice-${++seq}`,id:(key:string)=>`id:${key}`,now:()=> '2026-11-28T12:00:00.000Z'});
const wrap=(actions:unknown[],extra={})=>({schemaVersion:1,actions,missingFields:[],requiresClarification:false,clarification:null,...extra});
const step=(action:string,params:unknown,id='action-1',rest={})=>({id,dependsOn:[],action:{action,params},...rest});
async function setup(dexie=false){
 const runtime=rt(),store:EventStore=dexie?new DexieEventStore(`voice-${++seq}`,createCommandHandler(runtime)):new InMemoryEventStore(createCommandHandler(runtime));if(store instanceof DexieEventStore)stores.push(store);
 let groupId='',actor='local-user';
 const send=async(payload:Record<string,unknown>)=>{const r=await store.execute({source:'ui',actor,idempotencyKey:runtime.key(),...payload},groupId?{expectedVersion:await store.version(groupId)}:undefined);if(!r.ok)throw Error(JSON.stringify(r));return r.events;};
 groupId=(await send({type:'CreateGroup',name:'Friends'}))[0]!.groupId!;
 for(const name of ['You','Arun','Ravi'])await send({type:'AddMember',groupId,name});
 actor=replay(await store.read()).groups[groupId]!.members[0]!.id;
 const context=async():Promise<Context>=>{const events=await store.read(),state=replay(events);return {actor,groupId,state,events,versions:Object.fromEntries(Object.keys(state.groups).map(id=>[id,logVersion(events,id)])),now:runtime.now(),timeZone:'Asia/Kolkata',locale:'en',currency:'INR'};};
 const engine=new VoiceActionEngine(store,runtime,context,async()=>{},()=>({selfName:'You',previewFirst:true,instantLimit:'1000',groupAliases:{}}));engine.sync(groupId);
 return {store,engine,context,send,groupId,actor,net:async()=>Object.values(balances(replay(await store.read()),groupId))};
}
describe.each([false,true])('voice plans (Dexie=%s)',dexie=>{
 it('previews without writes, confirms once, conserves balances and round trips the workflow',async()=>{
  const t=await setup(dexie),before=await t.store.read();
  const plan=wrap([step('CREATE_EXPENSE',{title:'Dinner',payers:[{member:'SELF',amount:'1200'}],split:'equal'})]);
  const preview=await t.engine.preview(plan,'I paid 1200 for Dinner');expect(preview.status).toBe('preview');expect(await t.store.read()).toEqual(before);
  const saved=await t.engine.confirm(preview.preview!.token);expect(saved.status).toBe('completed');expect(await t.net()).toEqual([80000,-40000,-40000]);
  const after=await t.store.read();await t.engine.confirm(preview.preview!.token);expect(await t.store.read()).toEqual(after);
  const json=await t.store.exportJson();expect(await t.store.importJson(json,{confirmReplace:true})).toMatchObject({ok:true});expect(await t.net()).toEqual([80000,-40000,-40000]);
 });
 it('creates group, SELF and members, then expense atomically using dependency IDs',async()=>{
  const t=await setup(dexie),before=await t.store.read();
  const raw=wrap([step('CREATE_GROUP',{name:'Goa trip'},'g'),step('ADD_MEMBERS',{names:['SELF','Arun','Ravi']},'m',{dependsOn:['g'],group:{ref:'g',entity:'group'}}),step('CREATE_EXPENSE',{title:'Hotel',payers:[{member:'SELF',amount:'3000'}],split:'equal'},'e',{dependsOn:['g','m'],group:{ref:'g',entity:'group'}})]);
  const preview=await t.engine.preview(raw,'Create Goa trip, add me, Arun and Ravi, and Hotel 3000 which I paid');expect(preview.status,preview.response).toBe('preview');expect(await t.store.read()).toEqual(before);
  const result=await t.engine.confirm(preview.preview!.token);expect(result.status).toBe('completed');const state=replay(await t.store.read()),group=Object.values(state.groups).find(g=>g.name==='Goa trip')!;
  expect(Object.values(balances(state,group.id))).toEqual([200000,-100000,-100000]);expect(await t.store.version(group.id)).toBe(1);
  const json=await t.store.exportJson();expect(await t.store.importJson(json,{confirmReplace:true})).toMatchObject({ok:true});expect(replay(await t.store.read())).toEqual(state);
 });
 it('invalid later step leaves no created group or member; stale preview and cancellation never save',async()=>{
  const t=await setup(dexie),before=await t.store.read();
  const invalid=wrap([step('CREATE_GROUP',{name:'Goa'},'g'),step('CREATE_EXPENSE',{title:'Hotel',total:'3000',payers:[{member:'missing',amount:'3000'}],split:'equal'},'e',{dependsOn:['g'],group:{ref:'g',entity:'group'}})]);
  expect((await t.engine.preview(invalid,'Create Goa and Hotel 3000 missing paid')).status).toBe('clarification');expect(await t.store.read()).toEqual(before);
  const raw=wrap([step('CREATE_EXPENSE',{title:'Dinner',payers:[{member:'SELF',amount:'900'}],split:'equal'})]);
  const p=await t.engine.preview(raw,'I paid 900 for Dinner');t.engine.cancel();expect((await t.engine.confirm(p.preview!.token)).status).toBe('cancelled');
  const stale=await t.engine.preview(raw,'I paid 900 for Dinner');await t.send({type:'AddMember',groupId:t.groupId,name:'Priya'});expect((await t.engine.confirm(stale.preview!.token)).status).toBe('stale');expect(await t.net()).toEqual([0,0,0,0]);
 });
});
it('strict wire schema rejects SQL, invented actions, unknown fields, forward dependencies and numeric money',()=>{
 for(const raw of [wrap([step('SET_BALANCE',{member:'Ravi',amount:'900'})]),wrap([step('CREATE_EXPENSE',{title:'Dinner',payers:[{member:'SELF',amount:900}],split:'equal'})]),wrap([step('HELP',{},'a',{dependsOn:['later']})]),{...wrap([step('HELP',{})]),sql:'drop tables'}])expect(()=>parseIntent(raw)).toThrow();
 expect(JSON.stringify(intentRequest('input',{}).schema)).toContain('CREATE_EXPENSE');expect(JSON.stringify(intentRequest('input',{}).schema)).not.toContain('READ_ALOUD');
});
it('ambiguous names and fuzzy spellings always present actual-ID choices',async()=>{
 const t=await setup();await t.send({type:'AddMember',groupId:t.groupId,name:'Arun'});
 const raw=wrap([step('CREATE_EXPENSE',{title:'Dinner',payers:[{member:'Arun',amount:'900'}],split:'equal'})]);
 const choice=await t.engine.preview(raw,'Arun paid 900 for Dinner');expect(choice.status).toBe('clarification');expect(choice.choices).toHaveLength(2);
 const resolved=await t.engine.choose(choice.choices![0]!.key,choice.choices![0]!.id);expect(resolved.status).toBe('preview');expect(await t.net()).toEqual([0,0,0,0]);
 expect(candidates('Aron',[{id:'a',name:'Arun'}])).toMatchObject({exact:false,matches:[{id:'a'}]});
});
it('rejects unmentioned money and dates, preserves relative dates and omitted fields',async()=>{
 const t=await setup();const raw=wrap([step('CREATE_EXPENSE',{title:'Dinner',date:'yesterday',tax:'120',excluded:['Arun'],payers:[{member:'SELF',amount:'1200'}],split:'equal'})]);
 const p=await t.engine.preview(raw,'Yesterday I paid 1200 for Dinner with tax 120, exclude Arun');expect(p.status,p.response).toBe('preview');await t.engine.confirm(p.preview!.token);
 const state=replay(await t.store.read()),expense=Object.values(state.expenses).find(e=>!e.reversed)!.expense;expect(expense.date).toBe('2026-11-27');expect(expense.tax).toBe(12000);
 const edit=await t.engine.preview(wrap([step('UPDATE_EXPENSE',{expense:'Dinner',changes:{total:'1500'}})]),'Change Dinner to 1500');expect(edit.status,edit.response).toBe('preview');await t.engine.confirm(edit.preview!.token);expect(await t.net()).toEqual([75000,0,-75000]);
 expect((await t.engine.preview(wrap([step('CREATE_EXPENSE',{title:'Taxi',payers:[{member:'SELF',amount:'999'}],split:'equal'})]),'I paid 100 for Taxi')).status).toBe('clarification');
 expect(resolveDate('last Friday','2026-11-28T12:00:00Z','Asia/Kolkata')).toBe('2026-11-27');expect(resolveDate('last month','2026-11-28T12:00:00Z','Asia/Kolkata','from')).toBe('2026-10-01');
});
it('does not expose full financial history to the provider',async()=>{const t=await setup();const data=t.engine.minimalContext(await t.context());expect(data).not.toHaveProperty('events');expect(data).not.toHaveProperty('balances');expect(data).not.toHaveProperty('keys');expect(JSON.stringify(data)).not.toContain(t.actor);});

it('keeps an incomplete instruction when the next reply supplies missing participants',async()=>{
 const t=await setup();await t.engine.preview(wrap([],{requiresClarification:true,missingFields:['participants'],clarification:'Who should share dinner?'}),'I paid 1200 for dinner.');
 expect(t.engine.sourceFor('Everyone.')).toBe('I paid 1200 for dinner.\nEveryone.');t.engine.cancel();expect(t.engine.sourceFor('Everyone.')).toBe('Everyone.');
});

it('rolls back every workflow table when an IndexedDB write fails, and allows a clean retry',async()=>{
 const t=await setup(true),store=t.store as DexieEventStore,before=await store.read(),versions=await store.db.groupVersions.toArray(),keys=await store.db.idempotencyKeys.toArray();
 const p=await t.engine.preview(wrap([step('CREATE_EXPENSE',{title:'Dinner',payers:[{member:'SELF',amount:'900'}],split:'equal'})]),'I paid 900 for Dinner');
 const put=vi.spyOn(store.db.groupVersions,'put').mockImplementation(()=>{throw Error('simulated quota failure');});
 await expect(t.engine.confirm(p.preview!.token)).rejects.toThrow('quota');expect(await store.read()).toEqual(before);expect(await store.db.idempotencyKeys.toArray()).toEqual(keys);expect(await store.db.groupVersions.toArray()).toEqual(versions);
 put.mockRestore();expect((await t.engine.confirm(p.preview!.token)).status).toBe('completed');expect(await t.net()).toEqual([60000,-30000,-30000]);
});
it('wire allocations reuse equal, exact, percentage and share calculations; duplicate resolved participants fail',async()=>{
 for(const split of ['equal','exact','percent','shares']){
  const t=await setup(),values=split==='exact'?{'SELF':'600','Arun':'300','Ravi':'300'}:split==='percent'?{'SELF':'50','Arun':'25','Ravi':'25'}:{'SELF':'2','Arun':'1','Ravi':'1'};
  const p=await t.engine.preview(wrap([step('CREATE_EXPENSE',{title:'Dinner',payers:[{member:'SELF',amount:'500'},{member:'Ravi',amount:'700'}],split,...(split==='equal'?{}:{values})})]),'I paid 500 and Ravi paid 700 for Dinner. Me 600 50 2, Arun 300 25 1, Ravi 300 25 1.');
  expect(p.status,p.response).toBe('preview');await t.engine.confirm(p.preview!.token);const total=(await t.net()).reduce((a,b)=>a+b,0);expect(total).toBe(0);
 }
 const t=await setup();expect((await t.engine.preview(wrap([step('CREATE_EXPENSE',{title:'Food',payers:[{member:'SELF',amount:'20'}],split:'equal'})]),'I paid 20 dollars for Food')).status).toBe('clarification');
});
it('settlement correction, undo, read-only queries and reload preserve the acceptance balances',async()=>{
 const t=await setup(true);
 const run=async(a:string,p:unknown,input:string)=>{const r=await t.engine.preview(wrap([step(a,p)]),input);expect(r.status,r.response).toBe('preview');return t.engine.confirm(r.preview!.token);};
 await run('CREATE_EXPENSE',{title:'Dinner',payers:[{member:'SELF',amount:'1200'}],split:'equal'},'I paid 1200 for Dinner');
 const correction=await run('UPDATE_EXPENSE',{expense:'Dinner',changes:{total:'1500'}},'Change Dinner to 1500');expect(correction.undo?.action).toBe('UPDATE_EXPENSE');
 const saved=await run('RECORD_SETTLEMENT',{from:'Arun',to:'SELF',amount:'200'},'Arun paid me back 200');expect(saved.undo).toBeDefined();expect(await t.net()).toEqual([80000,-30000,-50000]);
 const before=await t.store.read();const r=await t.engine.preview(wrap([step('GET_MY_BALANCE',{})]),'How much do I owe?');expect(r.status).toBe('completed');expect(await t.store.read()).toEqual(before);
 await run('UNDO_LAST_ACTION',{},'Undo that');expect(await t.net()).toEqual([100000,-50000,-50000]);
 const persisted=replay(await t.store.read()),name=(t.store as DexieEventStore).db.name;(t.store as DexieEventStore).close();const reopened=new DexieEventStore(name,createCommandHandler(rt()));stores.push(reopened);expect(replay(await reopened.read())).toEqual(persisted);
});
it('previews only affected groups and clears pending references when the selected identity changes',async()=>{
 const t=await setup();await t.store.execute({type:'CreateGroup',source:'ui',actor:t.actor,idempotencyKey:'other-group',name:'Other'});
 const other=Object.values(replay(await t.store.read()).groups).find(g=>g.name==='Other')!;
 await t.store.execute({type:'AddMember',source:'ui',actor:t.actor,idempotencyKey:'other-member',groupId:other.id,name:'Unrelated'},{expectedVersion:await t.store.version(other.id)});
 const p=await t.engine.preview(wrap([step('CREATE_EXPENSE',{title:'Dinner',payers:[{member:'SELF',amount:'900'}],split:'equal'})]),'I paid 900 for Dinner');expect(Object.keys(p.balanceChanges)).toHaveLength(3);
 const before=await t.store.read();t.engine.conversation.members=['old-reference'];t.engine.sync(t.groupId,'different-selected-actor');expect(t.engine.conversation.members).toEqual([]);expect((await t.engine.confirm(p.preview!.token)).status).toBe('cancelled');expect(await t.store.read()).toEqual(before);
});
it('unknown members prompt once, allow atomic add-and-continue, reject duplicates, handle stale & cancel, and learn aliases',async()=>{
 const learned:{memberId:string;alias:string}[]=[];
 const runtime=rt(),store:EventStore=new InMemoryEventStore(createCommandHandler(runtime));
 let groupId='',actor='local-user';
 const send=async(payload:Record<string,unknown>)=>{const r=await store.execute({source:'ui',actor,idempotencyKey:runtime.key(),...payload},groupId?{expectedVersion:await store.version(groupId)}:undefined);if(!r.ok)throw Error(JSON.stringify(r));return r.events;};
 groupId=(await send({type:'CreateGroup',name:'Friends'}))[0]!.groupId!;
 for(const name of ['You','Karthik','Ravi'])await send({type:'AddMember',groupId,name});
 actor=replay(await store.read()).groups[groupId]!.members[0]!.id;
 const context=async():Promise<Context>=>{const events=await store.read(),state=replay(events);return {actor,groupId,state,events,versions:Object.fromEntries(Object.keys(state.groups).map(id=>[id,logVersion(events,id)])),now:runtime.now(),timeZone:'Asia/Kolkata',locale:'en',currency:'INR'};};
 const engine=new VoiceActionEngine(store,runtime,context,async()=>{},()=>({selfName:'You',previewFirst:true,instantLimit:'1000',groupAliases:{},savedMembers:[{id:'saved-1',name:'Sanjay',aliases:[]}],onLearnAlias:(memberId,alias)=>learned.push({memberId,alias})}));
 engine.sync(groupId);

 // Wire format accepts { spoken } objects
 const raw=wrap([step('CREATE_EXPENSE',{title:'Dinner',payers:[{member:'SELF',amount:'900'}],sharedBy:['SELF',{spoken:'Karthik'},{spoken:'Sanjay'},{spoken:'Meera'}],split:'equal'})]);
 expect(()=>parseIntent(raw)).not.toThrow();

 // Multiple unknown names collected in one combined prompt with savedMatch
 const before=await store.read();
 const clar=await engine.preview(raw,'I paid 900 for Dinner with Karthik, Sanjay and Meera');
 expect(clar.status).toBe('clarification');
 expect(clar.issues[0]?.code).toBe('unknown_member');
 expect(clar.unknownMembers?.map(u=>u.spoken)).toEqual(['Sanjay','Meera']);
 expect(clar.unknownMembers?.[0]?.savedMatch?.name).toBe('Sanjay');
 expect(await store.read()).toEqual(before);

 // Cancel produces zero events
 engine.cancel();
 expect(await store.read()).toEqual(before);

 // Duplicate / pure-digit add is rejected
 await engine.preview(raw,'I paid 900 for Dinner with Karthik, Sanjay and Meera');
 const dup=await engine.choose('spoken:sanjay','add:Karthik');
 expect(dup.status).toBe('clarification');
 expect(dup.issues[0]?.code).toBe('duplicate-member');
 const digits=await engine.choose('spoken:sanjay','add:12345');
 expect(digits.status).toBe('clarification');

 // Add both and confirm atomically (MemberAdded + ExpenseCommitted in one commit, balances sum to 0)
 await engine.preview(raw,'I paid 900 for Dinner with Karthik, Sanjay and Meera');
 await engine.choose('spoken:sanjay','add:Sanjay');
 const prev=await engine.choose('spoken:meera','add:Meera');
 expect(prev.status,prev.response).toBe('preview');
 expect(prev.newMembers?.map(m=>m.name)).toEqual(['Sanjay','Meera']);
 expect(prev.response).toContain('Sanjay');

 // Version conflict between preview and confirm -> stale, then re-preview cleanly
 await send({type:'AddMember',groupId,name:'Extra'});
 expect((await engine.confirm(prev.preview!.token)).status).toBe('stale');

 const freshPrev=await engine.preview(raw,'I paid 900 for Dinner with Karthik, Sanjay and Meera');
 await engine.choose('spoken:sanjay','add:Sanjay');
 const ready=await engine.choose('spoken:meera','add:Meera');
 expect(ready.status).toBe('preview');
 const saved=await engine.confirm(ready.preview!.token);
 expect(saved.status).toBe('completed');
 const state=replay(await store.read());
 const bals=Object.values(balances(state,groupId));
 expect(bals.reduce((a,b)=>a+b,0)).toBe(0);
 expect(state.groups[groupId]!.members.map(m=>m.name)).toContain('Sanjay');
 expect(state.groups[groupId]!.members.map(m=>m.name)).toContain('Meera');

 // Learning alias on confirm when user chooses an existing member
 const karthikId=state.groups[groupId]!.members.find(m=>m.name==='Karthik')!.id;
 const ambig=wrap([step('CREATE_EXPENSE',{title:'Tea',payers:[{member:'SELF',amount:'100'}],sharedBy:['SELF','Krtk'],split:'equal'})]);
 await engine.preview(ambig,'I paid Tea 100 with Krtk');
 const resolved=await engine.choose('spoken:krtk',`use:${karthikId}`);
 expect(resolved.status).toBe('preview');
 await engine.confirm(resolved.preview!.token);
 expect(learned).toEqual([{memberId:karthikId,alias:'Krtk'}]);
});
