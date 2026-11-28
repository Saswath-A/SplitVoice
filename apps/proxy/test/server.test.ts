import {test} from 'node:test';import assert from 'node:assert/strict';
import {createProxy} from '../src/server.ts';import {defaultConfig} from '../src/config.ts';
const origin='http://127.0.0.1:5173';
test('HTTP sessions isolate credentials, enforce Origin/CSRF, redact errors and support clearing',async()=>{
 let seenKey='';const app=createProxy(async(_url,init)=>{seenKey=new Headers(init?.headers).get('authorization')??'';return Response.json({choices:[{message:{content:JSON.stringify({schemaVersion:1,actions:[],missingFields:['command'],requiresClarification:true,clarification:'Specify an expense.'})}}]});},{});
 await new Promise<void>(resolve=>app.server.listen(0,'127.0.0.1',resolve));const addr=app.server.address();assert(addr&&typeof addr==='object');const base=`http://127.0.0.1:${addr.port}`;
 try{
  const session=await fetch(`${base}/api/session`,{method:'POST',headers:{origin}}),cookie=session.headers.get('set-cookie')!.split(';')[0]!,info=await session.json() as {csrf:string};
  assert.equal((await fetch(`${base}/api/session`,{headers:{origin:'https://evil.example'}})).status,403);
  assert.equal((await fetch(`${base}/api/config`,{method:'POST',headers:{origin,cookie},body:'{}'})).status,403);
  const headers={origin,cookie,'x-splitvoice-csrf':info.csrf,'content-type':'application/json'};
  const config={...defaultConfig(),intent:{...defaultConfig().intent,model:'test-model'}};
  const saved=await fetch(`${base}/api/config`,{method:'POST',headers,body:JSON.stringify({config,keys:{groq:'session-secret-never-returned'}})});assert.equal(saved.status,200);assert(!(await saved.text()).includes('session-secret-never-returned'));
  const second=await fetch(`${base}/api/session`,{headers:{origin}}),secondInfo=await second.json() as {credentials:{groq:boolean}};assert.equal(secondInfo.credentials.groq,false);
  const result=await fetch(`${base}/api/intent`,{method:'POST',headers,body:JSON.stringify({transcript:'Dinner',context:{},schema:{type:'object'},actions:[]})});assert.equal(result.status,200);assert.equal(seenKey,'Bearer session-secret-never-returned');assert(!(await result.text()).includes('session-secret-never-returned'));
  const deleted=await fetch(`${base}/api/session`,{method:'DELETE',headers});assert.equal(deleted.status,200);assert.equal((await fetch(`${base}/api/session`,{headers:{origin,cookie}})).status,200);
 }finally{await new Promise<void>((resolve,reject)=>app.server.close(e=>e?reject(e):resolve()));}
});

test('fallback only follows transient failures; session rate limits block upstream calls',async()=>{
 let groq=0,openai=0;const app=createProxy(async(url)=>{if(String(url).includes('groq')){groq++;return new Response('redacted-secret',{status:503});}openai++;return Response.json({choices:[{message:{content:JSON.stringify({schemaVersion:1,actions:[],requiresClarification:true,missingFields:['amount'],clarification:'Amount?'})}}]});},{});
 await new Promise<void>(resolve=>app.server.listen(0,'127.0.0.1',resolve));const address=app.server.address();assert(address&&typeof address==='object');const base=`http://127.0.0.1:${address.port}`;
 try{
  const s=await fetch(`${base}/api/session`,{headers:{origin}}),info=await s.json() as {csrf:string},cookie=s.headers.get('set-cookie')!.split(';')[0]!;
  const headers={origin,cookie,'x-splitvoice-csrf':info.csrf,'content-type':'application/json'},config={...defaultConfig(),intent:{provider:'groq',model:'primary',format:'json',timeoutMs:1000},fallback:{provider:'openai',model:'fallback',format:'json',timeoutMs:1000}};
  assert.equal((await fetch(`${base}/api/config`,{method:'POST',headers,body:JSON.stringify({config,keys:{groq:'fake-primary',openai:'fake-fallback'}})})).status,200);
  const response=await fetch(`${base}/api/intent`,{method:'POST',headers,body:JSON.stringify({transcript:'Dinner',context:{},schema:{type:'object'},actions:[]})});assert.equal(response.status,200);assert.equal((await response.json() as {fallback:boolean}).fallback,true);assert.equal(groq,2);assert.equal(openai,1);
  const session=[...app.sessions.values()][0]!;session.count=30;
  assert.equal((await fetch(`${base}/api/intent`,{method:'POST',headers,body:'{}'})).status,429);assert.equal(groq,2);
 }finally{await new Promise<void>((resolve,reject)=>app.server.close(e=>e?reject(e):resolve()));}
});

test('local health is free; speech keys save independently and failure reports contain no credentials',async()=>{
 let calls=0;const app=createProxy(async()=>{calls++;return Response.json({error:{message:'invalid api key fake-private-key'}},{status:401});},{});
 await new Promise<void>(resolve=>app.server.listen(0,'127.0.0.1',resolve));const addr=app.server.address();assert(addr&&typeof addr==='object');const base=`http://127.0.0.1:${addr.port}`;
 try{
  const health=await fetch(`${base}/api/health`,{method:'POST',headers:{origin}});assert.equal(health.status,200);assert.equal(calls,0);
  const s=await fetch(`${base}/api/session`,{method:'POST',headers:{origin}}),info=await s.json() as {csrf:string},cookie=s.headers.get('set-cookie')!.split(';')[0]!;
  const headers={origin,cookie,'x-splitvoice-csrf':info.csrf,'content-type':'application/json'};
  const config={...defaultConfig(),stt:{...defaultConfig().stt,enabled:true},intent:{...defaultConfig().intent,provider:'custom',baseUrl:''}};
  const save=await fetch(`${base}/api/config`,{method:'POST',headers,body:JSON.stringify({config,section:'speech',keys:{sarvam:' fake-private-key\n'}})});assert.equal(save.status,200);const data=await save.json() as {credentialSources:{sarvam:string}};assert.equal(data.credentialSources.sarvam,'session');assert.equal([...app.sessions.values()][0]!.keys.sarvam,'fake-private-key');assert.equal(calls,0);
  const failed=await fetch(`${base}/api/test`,{method:'POST',headers,body:JSON.stringify({target:'stt'})}),body=await failed.text();assert.equal(failed.status,401);assert(!body.includes('fake-private-key'));const diagnostic=JSON.parse(body).error.diagnostic;assert.equal(diagnostic.stage,'test');assert.equal(diagnostic.provider,'sarvam');assert.equal(diagnostic.upstreamStatus,401);assert(diagnostic.requestId);
 }finally{await new Promise<void>((resolve,reject)=>app.server.close(e=>e?reject(e):resolve()));}
});
