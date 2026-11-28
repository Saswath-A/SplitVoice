import {randomUUID,timingSafeEqual} from 'node:crypto';
import type {Server} from 'node:http';
import WebSocket,{WebSocketServer} from 'ws';
import type {Session} from './server.ts';
import type {AiConfig} from './types.ts';

export type ConnectSpeech=(url:URL,key:string)=>WebSocket;
export const connectSpeech:ConnectSpeech=(url,key)=>new WebSocket(url,{headers:{'api-subscription-key':key},handshakeTimeout:15000,maxPayload:128000,perMessageDeflate:false,followRedirects:false});
export function speechUrl(config:AiConfig['stt']){
 const url=new URL('wss://api.sarvam.ai/speech-to-text-realtime/ws');
 url.search=new URLSearchParams({model:'saaras:v4',language_code:config.autoDetect?'auto':config.language==='od-IN'?'or-IN':config.language,mode:'translate',stream_type:'fast',encoding:'linear16',sample_rate:'16000',endpointing:'vad'}).toString();
 return url;
}
export function speechError(code:unknown,status?:number){
 if(code==='invalid_subscription_key'||status===401)return 'invalid-credentials';
 if(code==='invalid_model')return 'model-unavailable';
 if(code==='inactivity_timeout'||status===408)return 'timeout';
 if(code==='quota_exceeded'||code==='insufficient_credits')return 'quota-exhausted';
 if(code==='rate_limit_exceeded'||status===429)return 'rate-limited';
 if(status===403)return 'permission-denied';
 if(code==='invalid_request')return 'stream-rejected';
 return 'provider-unavailable';
}
// Only this fixed destination receives credentials. No audio or upstream error text is logged.
export function attachLiveSpeech(server:Server,sessions:Map<string,Session>,origins:Set<string>,environment:NodeJS.ProcessEnv,connect:ConnectSpeech=connectSpeech){
 const active=new Set<Session>();
 const wss=new WebSocketServer({noServer:true,maxPayload:6400,perMessageDeflate:false,handleProtocols:protocols=>protocols.has('splitvoice-live')?'splitvoice-live':false});
 server.on('close',()=>{for(const client of wss.clients)client.terminate();wss.close();});
 server.on('upgrade',(req,socket,head)=>{
  const host=(req.headers.host??'').split(':')[0],origin=req.headers.origin;
  const id=/(?:^|;\s*)splitvoice_session=([a-f0-9]{48})/.exec(req.headers.cookie??'')?.[1],session=id?sessions.get(id):undefined;
  const protocols=(req.headers['sec-websocket-protocol']??'').split(',').map(p=>p.trim()),csrf=protocols.find(p=>p.startsWith('csrf.'))?.slice(5)??'';
  const allowed=['127.0.0.1','localhost','['].includes(host??'')&&['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress??'')&&typeof origin==='string'&&origins.has(origin);
  if(req.url!=='/api/stt/live'||!allowed||!session||session.expires<Date.now()||!protocols.includes('splitvoice-live')||!/^[a-f0-9]{48}$/.test(csrf)||csrf.length!==session.csrf.length||!timingSafeEqual(Buffer.from(csrf),Buffer.from(session.csrf))){socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');return;}
  wss.handleUpgrade(req,socket,head,local=>{
   const requestId=randomUUID(),started=Date.now();let upstream:WebSocket|undefined,ready=false,ended=false,finishing=false,owned=false;
   let finishTimer:ReturnType<typeof setTimeout>|undefined;
   const send=(data:unknown)=>{if(local.readyState===WebSocket.OPEN)local.send(JSON.stringify(data));};
   const fail=(code:string,status?:number)=>{if(ended)return;send({event:'error',code,...(status?{status}:{}),diagnostic:{requestId,stage:'transcription',provider:'sarvam',model:'saaras:v4',latencyMs:Date.now()-started,...(status?{upstreamStatus:status}:{})}});ended=true;local.close(1000);upstream?.terminate();};
   const lifetime=setTimeout(()=>fail('stream-limit'),10*60000);
   const opening=setTimeout(()=>fail('timeout'),20000);
   const ping=setInterval(()=>{if(upstream?.readyState===WebSocket.OPEN)upstream.send(JSON.stringify({event:'ping'}));},15000);
   local.on('error',()=>{upstream?.terminate();});
   local.on('close',()=>{clearTimeout(lifetime);clearTimeout(opening);clearInterval(ping);clearTimeout(finishTimer);upstream?.terminate();if(owned)active.delete(session);});
   if(active.has(session)){fail('stream-active');return;}
   if(!session.config.stt.enabled){fail('voice-disabled');return;}
   const key=(session.keys.sarvam??environment.SARVAM_API_KEY??'').trim();if(!key){fail('credentials-required');return;}
   if(Date.now()-session.window>60000){session.window=Date.now();session.count=0;}if(++session.count>30){fail('rate-limited',429);return;}
   active.add(session);owned=true;session.expires=Date.now()+1800000;
   try{upstream=connect(speechUrl(session.config.stt),key);}catch{fail('provider-unavailable');return;}
   upstream.on('unexpected-response',(_req,res)=>{res.resume();fail(speechError(undefined,res.statusCode),res.statusCode);});
   upstream.on('error',()=>fail('network-error'));
   upstream.on('close',()=>{if(!ended)fail('stream-interrupted');});
   upstream.on('message',bytes=>{
    let value:Record<string,unknown>;try{value=JSON.parse(bytes.toString()) as Record<string,unknown>;}catch{fail('invalid-response');return;}
    if(value.event==='session.begin'){ready=true;clearTimeout(opening);send({event:'ready',requestId,model:'saaras:v4'});}
    if(value.event==='transcript.partial'||value.event==='transcript.final'){
     if(typeof value.text!=='string'||value.text.length>8000||!Number.isInteger(value.utterance_idx)||Number(value.utterance_idx)<0||Number(value.utterance_idx)>10000){fail('invalid-response');return;}
     send({event:value.event,utterance_idx:value.utterance_idx,text:value.text,...(typeof value.language==='string'&&value.language.length<20?{language:value.language}:{})});
    }
    if(value.event==='error')fail(speechError(value.code,typeof value.status_code==='number'?value.status_code:undefined),typeof value.status_code==='number'?value.status_code:undefined);
    if(value.event==='session.end'){ended=true;send({event:'done',requestId,latencyMs:Date.now()-started});local.close(1000);}
   });
   let received=0;
   local.on('message',(bytes,binary)=>{
    if(ended)return;
    if(!id||sessions.get(id)!==session){fail('session-required');return;}
    if(binary){
     const audio=Buffer.from(bytes as Buffer);received+=audio.length;
     // At most 200 ms per frame, 10 minutes overall and 2 seconds queued.
     if(finishing||!ready||!audio.length||audio.length%2||audio.length>6400||received>19200000||!upstream||upstream.bufferedAmount>128000||received>(Date.now()-started+5000)*32){fail('invalid-audio');return;}
     upstream.send(JSON.stringify({event:'audio_input',audio:audio.toString('base64')}));
    }else if(bytes.toString()==='end'&&!finishing&&ready&&upstream?.readyState===WebSocket.OPEN){finishing=true;upstream.send(JSON.stringify({event:'end'}));finishTimer=setTimeout(()=>fail('timeout'),20000);}
    else {fail('invalid-request');}
   });
  });
 });
}
