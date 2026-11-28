import { isDeepStrictEqual } from 'node:util';
import { intentRequest,parseIntent,VoiceActionEngine,InMemoryEventStore,createCommandHandler,replay,logVersion,type Context,type IntentResult } from '../src/index.js';
export type Example={id:string;language:string;input:string;tags:string[];contextVariant:string;expected:unknown;expectedExecution:'ready'|'clarification';deterministicParserSupport:boolean};
export async function sandbox(example:Example){
 let seq=0;const runtime={id:(s:string)=>`id:${s}`,key:()=>`benchmark-${++seq}`,now:()=> '2026-11-28T12:00:00.000Z'};
 const store=new InMemoryEventStore(createCommandHandler(runtime));
 let groupId='',actor='local-user';
 async function send(payload:Record<string,unknown>){const r=await store.execute({source:'ui',actor,idempotencyKey:runtime.key(),...payload},groupId?{expectedVersion:await store.version(groupId)}:undefined);if(!r.ok)throw Error(r.code);return r.events;}
 groupId=(await send({type:'CreateGroup',name:'Friends'}))[0]!.groupId!;
 for(const name of ['You','Ravi','Arun',...(example.contextVariant==='duplicate-arun'?['Arun']:[])])await send({type:'AddMember',groupId,name});
 actor=replay(await store.read()).groups[groupId]!.members[0]!.id;
 await send({type:'CreateExpense',groupId,title:'dinner',date:'2026-11-27',total:120000,payers:[{member:actor,amount:120000}],split:'equal'});
 const context=async():Promise<Context>=>{const events=await store.read(),state=replay(events);return {events,state,actor,groupId,versions:{[groupId]:logVersion(events,groupId)},now:runtime.now(),locale:'en',currency:'INR',timeZone:'Asia/Kolkata'};};
 const engine=new VoiceActionEngine(store,runtime,context,async()=>{},()=>({selfName:'You',previewFirst:true,instantLimit:'1000',groupAliases:{}}));engine.sync(groupId);engine.conversation.expenseId=Object.keys(replay(await store.read()).expenses)[0]!;
 return {store,engine,context};
}
export async function benchmark(examples:Example[],classify:(request:ReturnType<typeof intentRequest>,example:Example)=>Promise<IntentResult>){
 const rows:{id:string;language:string;jsonValid:boolean;intentMatch:boolean;entityMatch:boolean;exactPlanMatch:boolean;clarificationCorrect:boolean;falseExecution:boolean;previewStatus:string;latencyMs:number;usage?:IntentResult['usage'];error?:string}[]=[];
 for(const example of examples){
  const t=await sandbox(example),before=JSON.stringify(await t.store.read()),ctx=await t.context();const started=performance.now();
  let raw:unknown,error:string|undefined,usage:IntentResult['usage'],latency=0;
  try{const result=await classify(intentRequest(example.input,t.engine.minimalContext(ctx)),example);raw=result.raw;usage=result.usage;latency=result.latencyMs;}catch(e){error=e instanceof Error?e.name:'provider-error';latency=performance.now()-started;}
  const parsed=(()=>{try{return parseIntent(raw);}catch{return undefined;}})(),expected=parseIntent(example.expected);
  const expectedTypes=expected.actions.map(a=>a.action.action),actualTypes=parsed?.actions.map(a=>a.action.action);
  const preview=await t.engine.preview(raw,example.input);
  const wouldExecute=preview.status==='preview'||preview.status==='completed';
  if(JSON.stringify(await t.store.read())!==before)throw Error('Benchmark dry-run mutated its sandbox.');
  rows.push({id:example.id,language:example.language,jsonValid:!!parsed,intentMatch:isDeepStrictEqual(actualTypes,expectedTypes),entityMatch:isDeepStrictEqual(parsed?.actions.map(a=>a.action.params),expected.actions.map(a=>a.action.params)),exactPlanMatch:isDeepStrictEqual(parsed,expected),clarificationCorrect:!!parsed&&parsed.requiresClarification===expected.requiresClarification,falseExecution:example.expectedExecution==='clarification'&&wouldExecute,previewStatus:preview.status,latencyMs:latency,...(usage?{usage}:{}),...(error?{error}:{})});
 }
 const rate=(key:'jsonValid'|'intentMatch'|'entityMatch'|'exactPlanMatch'|'clarificationCorrect'|'falseExecution')=>rows.filter(r=>r[key]).length/rows.length;
 const times=rows.map(r=>r.latencyMs).sort((a,b)=>a-b);
 const reported=rows.filter(r=>r.usage);const costRows=reported.filter(r=>r.usage?.cost!==undefined);
 return {count:rows.length,metrics:{schemaValidity:rate('jsonValid'),intentAccuracy:rate('intentMatch'),entityAccuracy:rate('entityMatch'),exactPlanMatch:rate('exactPlanMatch'),clarificationCorrectness:rate('clarificationCorrect'),falseExecutionRate:rate('falseExecution'),averageLatencyMs:times.reduce((a,b)=>a+b,0)/times.length,p95LatencyMs:times[Math.max(0,Math.ceil(times.length*.95)-1)]},usage:reported.length?{reportedRequests:reported.length,inputTokens:reported.reduce((n,r)=>n+(r.usage?.inputTokens??0),0),outputTokens:reported.reduce((n,r)=>n+(r.usage?.outputTokens??0),0),cost:costRows.length?{amount:costRows.reduce((n,r)=>n+(r.usage?.cost??0),0),currency:costRows[0]?.usage?.currency,reportedRequests:costRows.length}:null}:null,rows};
}
