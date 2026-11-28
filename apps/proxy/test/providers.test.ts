import {test} from 'node:test';
import assert from 'node:assert/strict';
import {HttpIntentProvider,providerFetch} from '../src/providers.ts';
import {SarvamStt} from '../src/stt.ts';
import {endpoint,validateConfig,defaultConfig} from '../src/config.ts';
import {ProviderError,providerIds,type Fetch,type IntentRequest} from '../src/types.ts';
const plan={schemaVersion:1,actions:[],missingFields:['command'],requiresClarification:true,clarification:'Give an expense command.'};
const request:IntentRequest={transcript:'I paid 900 for Dinner',context:{members:['You','Ravi']},schema:{type:'object'},actions:[{id:'CREATE_EXPENSE',description:'Create expense',examples:[]}]};
for(const id of providerIds.filter(p=>p!=='custom'))test(`${id}: authentication, request/response normalization and reported usage`,async()=>{
 let captured:RequestInit|undefined,url='';
 const fake:Fetch=async(input,init)=>{url=String(input);captured=init;return Response.json(id==='gemini'?{candidates:[{content:{parts:[{text:JSON.stringify(plan)}]}}],usageMetadata:{promptTokenCount:12,candidatesTokenCount:4}}:id==='anthropic'?{content:[{type:'tool_use',name:'propose_actions',input:plan}],usage:{input_tokens:12,output_tokens:4}}:id==='ollama'?{message:{content:JSON.stringify(plan)},prompt_eval_count:12,eval_count:4}:{choices:[{message:{content:JSON.stringify(plan)}}],usage:{prompt_tokens:12,completion_tokens:4,...(id==='openrouter'?{cost:0.0001}:{})}});};
 const provider=new HttpIntentProvider({provider:id,model:'test-model',format:id==='anthropic'?'tool':'schema',timeoutMs:1000},'fake-test-secret',fake);
 const result=await provider.classify(request);assert.deepEqual(result.raw,plan);assert.equal(result.provider,id);assert.equal(result.usage?.inputTokens,12);assert.equal(result.usage?.outputTokens,4);assert.equal(result.usage?.cost,id==='openrouter'?0.0001:undefined);
 const body=JSON.parse(String(captured?.body));assert(!String(captured?.body).includes('fake-test-secret'));assert(!url.includes('fake-test-secret'));assert.equal(captured?.redirect,'error');
 if(id==='gemini')assert.equal(body.generationConfig.responseMimeType,'application/json');
 else if(id==='anthropic')assert.equal(body.tools[0].name,'propose_actions');
 else if(id==='ollama')assert.equal(body.stream,false);
 else assert.equal(body.response_format.type,'json_schema');
});
test('Sarvam STT uses documented multipart parameters and preserves codemix/auto detection',async()=>{
 let headers:Headers|undefined,form:FormData|undefined;
 const fake:Fetch=async(input,init)=>{assert.equal(String(input),'https://api.sarvam.ai/speech-to-text');headers=new Headers(init?.headers);form=init?.body as FormData;return Response.json({transcript:'நான் 900 paid',language_code:'ta-IN'});};
 const stt=new SarvamStt('fake-test-secret',fake);const result=await stt.transcribe(new Blob(['audio'],{type:'audio/webm;codecs=opus'}),defaultConfig().stt);
 assert.equal(result.transcript,'நான் 900 paid');assert.equal(headers?.get('api-subscription-key'),'fake-test-secret');assert.equal(headers?.has('content-type'),false);assert.equal(form?.get('model'),'saaras:v4');assert.equal(form?.get('language_code'),'unknown');assert.equal(form?.get('mode'),'codemix');assert(form?.get('file') instanceof Blob);
});
test('bounded retries, rate limits, cancellation and invalid credentials are normalized without raw errors',async()=>{
 let count=0;const fetcher:Fetch=async()=>{count++;return count===1?new Response('',{status:429}):Response.json({ok:true});};
 await providerFetch('https://api.example.test',{},1000,undefined,fetcher);assert.equal(count,2);
 count=0;await assert.rejects(providerFetch('https://api.example.test',{},1000,undefined,async()=>{count++;return new Response('secret from upstream',{status:401});}),e=>e instanceof ProviderError&&e.code==='invalid-credentials'&&!e.message.includes('secret'));assert.equal(count,1);
 const abort=new AbortController();abort.abort();await assert.rejects(providerFetch('https://api.example.test',{},1000,abort.signal,async(_u,i)=>{i?.signal?.throwIfAborted();return Response.json({});}),e=>e instanceof ProviderError&&e.code==='cancelled');
});
test('custom endpoints require exact operator trust; local Ollama is separate and redirects are disabled',()=>{
 const old=process.env.TRUSTED_CUSTOM_ENDPOINTS;process.env.TRUSTED_CUSTOM_ENDPOINTS='https://trusted.example/v1';
 try{assert.equal(endpoint({provider:'custom',model:'m',format:'json',timeoutMs:1000,baseUrl:'https://trusted.example/v1'}),'https://trusted.example/v1');
 for(const baseUrl of ['http://169.254.169.254/latest','file:///etc/passwd','https://user:password@trusted.example/v1','https://trusted.example/v1?key=secret'])assert.throws(()=>endpoint({provider:'custom',model:'m',format:'json',timeoutMs:1000,baseUrl}));
 assert.throws(()=>endpoint({provider:'ollama',model:'m',format:'json',timeoutMs:1000,baseUrl:'http://remote.example:11434'}));
 assert.throws(()=>validateConfig({...defaultConfig(),apiKey:'must not persist'}));}finally{if(old===undefined)delete process.env.TRUSTED_CUSTOM_ENDPOINTS;else process.env.TRUSTED_CUSTOM_ENDPOINTS=old;}
});
test('invalid provider JSON and invented envelope fields fail closed',async()=>{
 for(const content of ['{broken',JSON.stringify({...plan,executeSql:'DROP TABLE'})]){
  const p=new HttpIntentProvider({provider:'groq',model:'test-model',format:'json',timeoutMs:1000},'fake-key',async()=>Response.json({choices:[{message:{content}}]}));
  await assert.rejects(p.classify(request),e=>e instanceof ProviderError&&e.code==='invalid-response');
 }
});

test('custom OpenAI-compatible transport and Gemini/Anthropic native structured formats are distinct',async()=>{
 const old=process.env.TRUSTED_CUSTOM_ENDPOINTS;process.env.TRUSTED_CUSTOM_ENDPOINTS='https://trusted.example/v1';
 try{
  for(const provider of ['custom','gemini','anthropic'] as const){
   const cfg={provider,model:'test-model',format:provider==='anthropic'?'schema':'tool',timeoutMs:1000,...(provider==='custom'?{baseUrl:'https://trusted.example/v1'}:{})} as const;
   const p=new HttpIntentProvider(cfg,'fake-key',async(_url,init)=>{
    const body=JSON.parse(String(init?.body));
    if(provider==='custom'){assert.equal(body.tools[0].function.name,'propose_actions');return Response.json({choices:[{message:{tool_calls:[{function:{name:'propose_actions',arguments:JSON.stringify(plan)}}]}}]});}
    if(provider==='gemini'){assert(body.tools[0].functionDeclarations[0].parametersJsonSchema);return Response.json({candidates:[{content:{parts:[{functionCall:{name:'propose_actions',args:plan}}]}}]});}
    assert.equal(body.output_config.format.type,'json_schema');return Response.json({content:[{type:'text',text:JSON.stringify(plan)}]});
   });assert.deepEqual((await p.classify(request)).raw,plan);
  }
 }finally{if(old===undefined)delete process.env.TRUSTED_CUSTOM_ENDPOINTS;else process.env.TRUSTED_CUSTOM_ENDPOINTS=old;}
});
test('timeout, exhausted rate limit and network errors have bounded retries and sanitized details',async()=>{
 const blocked:Fetch=async(_u,init)=>new Promise((_resolve,reject)=>{init?.signal?.addEventListener('abort',()=>reject(init.signal?.reason),{once:true});});
 await assert.rejects(providerFetch('https://example.test',{},10,undefined,blocked),e=>e instanceof ProviderError&&e.code==='timeout');
 let calls=0;await assert.rejects(providerFetch('https://example.test',{},1000,undefined,async()=>{calls++;return new Response('PRIVATE',{status:429});}),e=>e instanceof ProviderError&&e.code==='rate-limited');assert.equal(calls,2);
 calls=0;await assert.rejects(providerFetch('https://example.test',{},1000,undefined,async()=>{calls++;throw Error('PRIVATE');}),e=>e instanceof ProviderError&&e.code==='network-error'&&!e.message.includes('PRIVATE'));assert.equal(calls,2);
 assert.throws(()=>validateConfig({...defaultConfig(),intent:{...defaultConfig().intent,provider:'ollama',format:'tool'}}));
});

test('distinguishes credentials, permission, quota, model and format failures without returning provider text',async()=>{
 const cases:[number,string,string][]=[
  [401,'fake-private-key unauthorized','invalid-credentials'],[403,'Project access denied fake-private-key','permission-denied'],
  [429,'insufficient_quota fake-private-key','quota-exhausted'],[400,'model_not_found fake-private-key','model-unavailable'],
  [400,'response_format unsupported fake-private-key','unsupported-format'],[402,'payment required fake-private-key','quota-exhausted'],
 ];
 for(const [status,message,code] of cases){let calls=0;const p=new HttpIntentProvider({provider:'groq',model:'test-model',format:'json',timeoutMs:1000},'fake-private-key',async()=>{calls++;return Response.json({error:{message}},{status});});await assert.rejects(p.classify(request),e=>e instanceof ProviderError&&e.code===code&&e.upstreamStatus===status&&!JSON.stringify(e).includes('fake-private-key'));assert.equal(calls,1);}
});
test('uploaded MP3 and FLAC keep a supported filename when forwarded to Sarvam',async()=>{
 for(const [type,extension] of [['audio/mpeg','mp3'],['audio/flac','flac'],['audio/opus','opus']] as const){
  const provider=new SarvamStt('fake-key',async(_url,init)=>{const file=(init!.body as FormData).get('file') as File;assert.equal(file.name,`utterance.${extension}`);assert.equal(file.type,type);return Response.json({transcript:'I paid 1200',language_code:'en-IN'});});
  await provider.transcribe(new Blob(['fixture'],{type}),defaultConfig().stt);
 }
});
test('Sarvam 400 audio and retired-model failures are specific and do not disclose upstream text',async()=>{
 for(const [message,code] of [['Failed to read the file, please check the audio format.','invalid-audio'],['Unsupported audio format','invalid-audio'],["Model saaras:v3 is deprecated; use saaras:v4.",'model-unavailable']]){
  const p=new HttpIntentProvider({provider:'sarvam',model:'saaras:v3',format:'json',timeoutMs:1000},'fake-private-key',async()=>Response.json({detail:`${message} fake-private-key`},{status:400}));
  await assert.rejects(p.classify(request),e=>e instanceof ProviderError&&e.code===code&&e.upstreamStatus===400&&!JSON.stringify(e).includes('fake-private-key'));
 }
});
