import {test} from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import WebSocket,{WebSocketServer} from 'ws';
import {createProxy} from '../src/server.ts';
import {speechUrl,speechError} from '../src/live-stt.ts';
import {defaultConfig} from '../src/config.ts';
const origin='http://127.0.0.1:5173';
test('realtime uses the documented endpoint, model, auto language, raw PCM and fixed error codes',()=>{
 const url=speechUrl({...defaultConfig().stt,model:'saaras:v3',autoDetect:true});
 assert.equal(url.origin,'wss://api.sarvam.ai');assert.equal(url.pathname,'/speech-to-text-realtime/ws');assert.equal(url.searchParams.get('model'),'saaras:v4');assert.equal(url.searchParams.get('language_code'),'auto');assert.equal(url.searchParams.get('encoding'),'linear16');assert.equal(url.searchParams.get('sample_rate'),'16000');assert.equal(url.searchParams.get('stream_type'),'fast');
 assert.equal(speechError('invalid_subscription_key',401),'invalid-credentials');assert.equal(speechError('invalid_request',400),'stream-rejected');assert.equal(speechError('private-message',429),'rate-limited');
});
test('authenticated local stream forwards PCM and normalized partial/final events; rejects unsafe origins and CSRF',async()=>{
 const provider=new WebSocketServer({port:0,host:'127.0.0.1'});await once(provider,'listening');const address=provider.address();assert(address&&typeof address==='object');let key='',calls=0;const received:unknown[]=[];
 provider.on('connection',socket=>{socket.send(JSON.stringify({event:'session.begin'}));socket.on('message',raw=>{const value=JSON.parse(raw.toString());received.push(value);if(value.event==='audio_input'){socket.send(JSON.stringify({event:'transcript.partial',utterance_idx:0,text:'I paid'}));socket.send(JSON.stringify({event:'transcript.final',utterance_idx:0,text:'I paid 900.'}));}if(value.event==='end')socket.send(JSON.stringify({event:'session.end'}));});});
 const app=createProxy(fetch,{},(url,secret)=>{calls++;assert.equal(url.protocol,'wss:');key=secret;return new WebSocket(`ws://127.0.0.1:${address.port}`);});
 await new Promise<void>(r=>app.server.listen(0,'127.0.0.1',r));const local=app.server.address();assert(local&&typeof local==='object');const base=`http://127.0.0.1:${local.port}`;
 try{
  const response=await fetch(`${base}/api/session`,{method:'POST',headers:{origin}}),cookie=response.headers.get('set-cookie')!.split(';')[0]!,info=await response.json() as {csrf:string};
  const session=[...app.sessions.values()][0]!;session.config.stt.enabled=true;session.keys.sarvam='test-only-private-key';
  const open=(originValue=origin,token=info.csrf)=>new WebSocket(base.replace('http','ws')+'/api/stt/live',['splitvoice-live',`csrf.${token}`],{headers:{origin:originValue,cookie}});
  for(const bad of [open('https://evil.example'),open(origin,'wrong-token')]){await once(bad,'error');}assert.equal(calls,0);
  const ws=open(),messages:Record<string,unknown>[]=[];ws.on('message',raw=>{const value=JSON.parse(raw.toString());messages.push(value);if(value.event==='ready')ws.send(new Uint8Array([0,0,128,0]));if(value.event==='transcript.final')ws.send('end');});await once(ws,'close');
  assert.equal(key,'test-only-private-key');assert.deepEqual(messages.map(m=>m.event),['ready','transcript.partial','transcript.final','done']);assert.equal((received[0] as {audio:string}).audio,'AACAAA==');assert.equal(JSON.stringify(messages).includes(key),false);
  // Provider bodies are never forwarded, including when they contain a key.
  provider.removeAllListeners('connection');provider.on('connection',s=>s.send(JSON.stringify({event:'error',code:'invalid_subscription_key',status_code:401,message:key,is_fatal:true})));
  const failing=open(),errors:unknown[]=[];failing.on('message',raw=>errors.push(JSON.parse(raw.toString())));await once(failing,'close');assert.equal((errors[0] as {code:string}).code,'invalid-credentials');assert(!JSON.stringify(errors).includes(key));
 }finally{for(const client of provider.clients)client.terminate();await new Promise<void>(r=>app.server.close(()=>r()));await new Promise<void>(r=>provider.close(()=>r()));}
});
