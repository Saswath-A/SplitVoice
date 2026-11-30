import { createServer,type IncomingMessage,type ServerResponse } from 'node:http';
import { randomBytes,randomUUID,timingSafeEqual } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { loadEnvFile } from 'node:process';
import { defaultConfig,keyEnv,validateConfig,validateRequest } from './config.ts';
import { HttpIntentProvider } from './providers.ts';
import {interpret,executeConfirmed} from './prototype.ts';
import { SarvamStt } from './stt.ts';
import { SarvamTts } from './tts.ts';
import {attachLiveSpeech,type ConnectSpeech} from './live-stt.ts';
import { providerIds,ProviderError,type AiConfig,type ProviderId,type Fetch } from './types.ts';
export type Session={csrf:string;expires:number;keys:Partial<Record<ProviderId,string>>;config:AiConfig;window:number;count:number};
export function createProxy(fetcher:Fetch=fetch,environment:NodeJS.ProcessEnv=process.env,connectSpeech?:ConnectSpeech) {
 const sessions=new Map<string,Session>(),origins=new Set((environment.ALLOWED_ORIGINS??'http://127.0.0.1:5173,http://localhost:5173,http://127.0.0.1:4173,http://localhost:4173,http://127.0.0.1:3000,http://localhost:3000,http://127.0.0.1:5183').split(',').map(s=>s.trim()));
 for(const origin of origins){const url=new URL(origin);if(!['localhost','127.0.0.1','[::1]'].includes(url.hostname))throw new Error('Hosted origins require a separate authenticated deployment.');}
 if(environment.JUDGE_ORIGIN)origins.add(environment.JUDGE_ORIGIN.trim().replace(/\/$/,''));
 if(environment.RENDER_EXTERNAL_URL)origins.add(environment.RENDER_EXTERNAL_URL.trim().replace(/\/$/,''));
 if(environment.RAILWAY_PUBLIC_DOMAIN)origins.add(`https://${environment.RAILWAY_PUBLIC_DOMAIN.trim()}`);
 const json=(res:ServerResponse,status:number,data:unknown)=>{res.writeHead(status,{'content-type':'application/json','cache-control':'no-store','x-content-type-options':'nosniff','referrer-policy':'no-referrer'});res.end(JSON.stringify(data));};
 const equal=(a:string,b:string)=>a.length===b.length&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
 async function body(req:IncomingMessage,max=768000):Promise<Buffer>{const buffers:Buffer[]=[];let length=0;for await(const chunk of req){length+=chunk.length;if(length>max)throw new ProviderError('request-too-large',413);buffers.push(Buffer.from(chunk));}return Buffer.concat(buffers);}
 const server=createServer(async(req,res)=>{
  const started=Date.now(),requestId=randomUUID();let stage='proxy',provider:string|undefined,model:string|undefined;
  res.setHeader('x-splitvoice-request-id',requestId);
  const controller=new AbortController();res.on('close',()=>{if(!res.writableEnded)controller.abort();});
  try {
   const host=(req.headers.host??'').split(':')[0]??'',origin=req.headers.origin;
   if(!['127.0.0.1','localhost','['].includes(host)||!['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress??'')||typeof origin!=='string'||!origins.has(origin))throw new ProviderError('origin-rejected',403);
   res.setHeader('access-control-allow-origin',origin);res.setHeader('access-control-allow-credentials','true');res.setHeader('vary','Origin');
   if(req.method==='OPTIONS'){res.setHeader('access-control-allow-headers','content-type,x-splitvoice-csrf');res.setHeader('access-control-allow-methods','GET,POST,DELETE');res.writeHead(204);res.end();return;}
   const route=new URL(req.url??'/',`http://${req.headers.host}`).pathname;
   if(route==='/api/health'&&req.method==='POST'){json(res,200,{ok:true,service:'splitvoice-local-proxy',protocolVersion:1,requestId});return;}
   let id=/(?:^|;\s*)splitvoice_session=([a-f0-9]{48})/.exec(req.headers.cookie??'')?.[1];
   const now=Date.now();for(const [sid,s]of sessions)if(s.expires<now)sessions.delete(sid);
   let session=id?sessions.get(id):undefined;
   if(!session&&route==='/api/session'&&['GET','POST'].includes(req.method??'')){
    if(sessions.size>=100)throw new ProviderError('session-limit',429);
    id=randomBytes(24).toString('hex');session={csrf:randomBytes(24).toString('hex'),expires:now+1800000,keys:{},config:defaultConfig(environment),window:now,count:0};sessions.set(id,session);
    res.setHeader('set-cookie',`splitvoice_session=${id}; HttpOnly; SameSite=Strict; Path=/api`);
   }
   if(!session)throw new ProviderError('session-required',401);session.expires=now+1800000;
   if(req.method!=='GET'&&!(route==='/api/session'&&req.method==='POST')&&!equal(String(req.headers['x-splitvoice-csrf']??''),session.csrf))throw new ProviderError('csrf-rejected',403);
   const key=(provider:ProviderId)=>(session!.keys[provider]??environment[keyEnv[provider]]??'').trim();
   const sources=()=>Object.fromEntries(providerIds.map(id=>[id,session!.keys[id]?'session':environment[keyEnv[id]]?.trim()?'environment':'missing']));
   if(route==='/api/session'&&['GET','POST'].includes(req.method??'')){json(res,200,{csrf:session.csrf,config:session.config,credentials:Object.fromEntries(providerIds.map(id=>[id,Boolean(key(id))])),credentialSources:sources(),expiresAt:new Date(session.expires).toISOString(),providers:providerIds});return;}
   if(route==='/api/session'&&req.method==='DELETE'){sessions.delete(id!);res.setHeader('set-cookie','splitvoice_session=; HttpOnly; SameSite=Strict; Path=/api; Max-Age=0');json(res,200,{ok:true});return;}
   if(route==='/api/config'&&req.method==='POST'){
    stage='configuration';const input=JSON.parse((await body(req)).toString()) as Record<string,unknown>;
    if(Object.keys(input).some(k=>!['config','keys','clearKeys','section'].includes(k)))throw new ProviderError('invalid-config',400);
    if(input.section!==undefined&&!['all','speech','intent'].includes(String(input.section)))throw new ProviderError('invalid-config',400);
    const incoming=input.config as AiConfig;
    const config=validateConfig(input.section==='speech'?{...session.config,stt:incoming?.stt}:input.section==='intent'?{...session.config,intent:incoming?.intent,fallback:incoming?.fallback}:incoming);const keys=input.keys;
    if(!keys||typeof keys!=='object'||Array.isArray(keys)||Object.entries(keys).some(([k,v])=>!providerIds.includes(k as ProviderId)||typeof v!=='string'||v.length>512||/[\r\n]/.test(v.trim())))throw new ProviderError('invalid-config',400);
    if(input.clearKeys===true)session.keys={};
    for(const [k,v]of Object.entries(keys))if(typeof v==='string'&&v.trim())session.keys[k as ProviderId]=v.trim();
    session.config=config;json(res,200,{ok:true,config,credentials:Object.fromEntries(providerIds.map(id=>[id,Boolean(key(id))])),credentialSources:sources()});return;
   }
   if(now-session.window>60000){session.window=now;session.count=0;}if(++session.count>30)throw new ProviderError('rate-limited',429);
   if(route==='/api/stt'&&req.method==='POST'){
    stage='transcription';provider='sarvam';model=session.config.stt.model;
    if(!session.config.stt.enabled)throw new ProviderError('voice-disabled',400);
    const bytes=await body(req,8*1024*1024),form=await new Request('http://localhost',{method:'POST',headers:{'content-type':req.headers['content-type']??''},body:new Uint8Array(bytes)}).formData();
    const file=form.get('file');if(!(file instanceof Blob))throw new ProviderError('invalid-audio',400);
    json(res,200,await new SarvamStt(key('sarvam'),fetcher).transcribe(file,session.config.stt,controller.signal));return;
   }
   if(route==='/api/tts'&&req.method==='POST'){
    stage='tts';provider='sarvam';model='bulbul:v3';
    const input=JSON.parse((await body(req)).toString()) as {text?:unknown;language?:unknown};
    if(typeof input.text!=='string'||!input.text.trim()||input.text.length>1000||(input.language!==undefined&&typeof input.language!=='string'))throw new ProviderError('invalid-request',400);
    json(res,200,await new SarvamTts(key('sarvam'),fetcher).synthesize(input.text,input.language,{config:session.config.intent,key:key(session.config.intent.provider)},controller.signal));return;
   }
   if(route==='/api/test'&&req.method==='POST'){
    stage='test';const input=JSON.parse((await body(req)).toString()) as {target?:string};
    const target=input.target==='fallback'?session.config.fallback:session.config.intent;provider=input.target==='stt'?'sarvam':target?.provider;model=input.target==='stt'?session.config.stt.model:target?.model;
    if(input.target==='stt')json(res,200,await new SarvamStt(key('sarvam'),fetcher).testConnection(session.config.stt,controller.signal));
    else if(input.target==='intent')json(res,200,await new HttpIntentProvider(session.config.intent,key(session.config.intent.provider),fetcher).testConnection(controller.signal));
    else if(input.target==='fallback'&&session.config.fallback)json(res,200,await new HttpIntentProvider(session.config.fallback,key(session.config.fallback.provider),fetcher).testConnection(controller.signal));
    else throw new ProviderError('invalid-request',400);return;
   }
   if(route==='/api/interpret'&&req.method==='POST'){
    stage='normalization';provider=session.config.intent.provider;model=session.config.intent.model;
    const input=JSON.parse((await body(req)).toString()) as Record<string,unknown>;
    if(Object.keys(input).some(k=>!['transcript','context'].includes(k))||typeof input.transcript!=='string'||!input.transcript.trim()||input.transcript.length>8000||!input.context||typeof input.context!=='object'||Array.isArray(input.context))throw new ProviderError('invalid-request',400);
    stage='interpretation';json(res,200,await interpret(input.transcript,input.context as Record<string,unknown>,session.config.intent,key(session.config.intent.provider),fetcher,controller.signal));return;
   }
   if(route==='/api/execute'&&req.method==='POST'){
    stage='execution';json(res,200,executeConfirmed(JSON.parse((await body(req,8*1024*1024)).toString())));return;
   }
   if(route==='/api/intent'&&req.method==='POST'){
    stage='intent';provider=session.config.intent.provider;model=session.config.intent.model;
    const request=validateRequest(JSON.parse((await body(req)).toString()));let result;
    try{result=await new HttpIntentProvider(session.config.intent,key(session.config.intent.provider),fetcher).classify(request,controller.signal);}
    catch(e){if(!(e instanceof ProviderError)||!e.retryable||!session.config.fallback||controller.signal.aborted)throw e;provider=session.config.fallback.provider;model=session.config.fallback.model;result={...await new HttpIntentProvider(session.config.fallback,key(session.config.fallback.provider),fetcher).classify(request,controller.signal),fallback:true};}
    json(res,200,result);return;
   }
   throw new ProviderError('not-found',404);
  } catch(error){if(!res.headersSent&&!res.destroyed){const e=error instanceof ProviderError?error:new ProviderError('invalid-request',400);json(res,e.status,{error:{code:e.code,diagnostic:{requestId,stage,retryable:e.retryable,latencyMs:Date.now()-started,...(provider?{provider}:{}),...(model?{model}:{}),...(e.upstreamStatus?{upstreamStatus:e.upstreamStatus}:{})}}});}}
 });
 attachLiveSpeech(server,sessions,origins,environment,connectSpeech);
 server.requestTimeout=60000;server.headersTimeout=10000;return {server,sessions};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 try{loadEnvFile(resolve(import.meta.dirname,'../../../.env'));}catch{/* Environment variables remain supported without a file. */}
 if(process.env.PROXY_HOST&&!['127.0.0.1','localhost','::1'].includes(process.env.PROXY_HOST))throw new Error('The local companion refuses non-loopback binding.');
 const port=Number(process.env.PROXY_PORT??8787);if(!Number.isInteger(port)||port<1024||port>65535)throw new Error('Invalid proxy port');
 createProxy().server.listen(port,'127.0.0.1',()=>{console.log(`SplitVoice local API: http://127.0.0.1:${port}`);});
}
