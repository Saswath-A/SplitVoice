import { intentRequest, parseIntent, type IntentProvider, type IntentResult, type SttProvider, type VoicePreferences } from '@splitvoice/shared';
import {microphoneWav} from './pcm.js';
import type { AiConfig } from '../../proxy/src/types.js';
export type { AiConfig };
export {providerIds as providers} from '../../proxy/src/types.js';
export type ApiDiagnostic = {requestId?:string;stage?:string;provider?:string;model?:string;upstreamStatus?:number;latencyMs?:number;retryable?:boolean};
export class ApiError extends Error {
 constructor(readonly code:string,readonly status?:number,readonly diagnostic?:ApiDiagnostic){super(code);}
}
export type CredentialSource='session'|'environment'|'missing'|'configured';
export type SessionInfo={csrf:string;config:AiConfig;credentials:Record<string,boolean>;credentialSources?:Record<string,CredentialSource>;expiresAt?:string};
export type RequestTrace={id:string;route:string;at:string;status:'success'|'error';latencyMs:number;httpStatus?:number;code?:string;diagnostic?:ApiDiagnostic};
export const initialConfig:AiConfig={intent:{provider:'groq',model:'',format:'json',timeoutMs:20000},fallback:null,stt:{enabled:false,model:'saaras:v4',language:'en-IN',autoDetect:true,mode:'codemix'},previewFirst:true,instantLimit:'1000',selfName:'',groupAliases:{}};
export class ProxyClient {
 csrf='';config:AiConfig=structuredClone(initialConfig);credentials:Record<string,boolean>={};credentialSources:Record<string,CredentialSource>={};expiresAt:string|undefined;
 last:IntentResult|{error:string;latencyMs:number}|undefined;
 readonly trace:RequestTrace[]=[];
 private sessionRequest:Promise<SessionInfo>|undefined;
 private listeners=new Set<()=>void>();
 subscribe(fn:()=>void){this.listeners.add(fn);return()=>{this.listeners.delete(fn);};}
 private changed(){for(const fn of this.listeners)fn();}
 private remember(entry:RequestTrace){this.trace.push(entry);if(this.trace.length>20)this.trace.shift();this.changed();}
 private credentialState(data:Pick<SessionInfo,'credentials'|'credentialSources'>){this.credentials=data.credentials;this.credentialSources=data.credentialSources??Object.fromEntries(Object.entries(data.credentials).map(([k,v])=>[k,v?'configured':'missing']));}
 async session(signal?:AbortSignal):Promise<SessionInfo>{
  if(this.sessionRequest)return this.sessionRequest;
  const request=(async()=>{const data=await this.call('/session',undefined,signal,false,'POST') as SessionInfo;this.csrf=data.csrf;this.credentialState(data);this.expiresAt=data.expiresAt;this.changed();return data;})();
  this.sessionRequest=request;try{return await request;}finally{if(this.sessionRequest===request)this.sessionRequest=undefined;}
 }
 async health(signal?:AbortSignal){
  try{const result=await this.call('/health',undefined,signal,false,'POST') as {ok:boolean;service:string;protocolVersion:number};if(result.service!=='splitvoice-local-proxy'||result.protocolVersion!==1)throw new ApiError('proxy-incompatible');return result;}
  catch(error){if(error instanceof ApiError&&(error.status===404||error.code==='not-found'))throw new ApiError('proxy-incompatible',error.status);throw error;}
 }
 async call(path:string,body:unknown,signal?:AbortSignal,auth=true,method?:string,recovered=false):Promise<unknown> {
  if(auth&&!this.csrf)await this.session(signal);
  const started=performance.now(),at=new Date().toISOString(),headers:Record<string,string>={};if(auth)headers['x-splitvoice-csrf']=this.csrf;
  if(body!==undefined&&!(body instanceof FormData))headers['content-type']='application/json';
  let id:string=crypto.randomUUID(),httpStatus:number|undefined;
  const timed=['/session','/config','/health'].includes(path)?AbortSignal.timeout(8000):AbortSignal.timeout(300000);
  const combined=signal?AbortSignal.any([signal,timed]):timed;
  try {
   const response=await fetch(`/api${path}`,{method:method??(body===undefined?'GET':'POST'),credentials:'same-origin',headers,...(body!==undefined?{body:body instanceof FormData?body:JSON.stringify(body)}:{}),signal:combined,cache:'no-store'});
   httpStatus=response.status;id=response.headers.get('x-splitvoice-request-id')??id;
   let data:{error?:{code?:string;diagnostic?:ApiDiagnostic}};
   try{data=await response.json();}catch{throw new ApiError('proxy-unavailable',response.status);}
   if(!response.ok){
    const code=typeof data.error?.code==='string'&&/^[a-z-]{1,60}$/.test(data.error.code)?data.error.code:'request-failed';
    if(auth&&!recovered&&['session-required','csrf-rejected'].includes(code)){
     this.remember({id,route:path,at,status:'error',latencyMs:Math.round(performance.now()-started),httpStatus,code});
     this.csrf='';this.credentials={};this.credentialSources={};await this.session(signal);
     // The rejected local request never reached a provider. Restore only safe preferences.
     if(path!=='/config')await this.call('/config',{config:this.config,keys:{}},signal,true,'POST',true);
     return this.call(path,body,signal,auth,method,true);
    }
    throw new ApiError(code,response.status,data.error?.diagnostic);
   }
   this.remember({id,route:path,at,status:'success',latencyMs:Math.round(performance.now()-started),httpStatus});return data;
  }catch(error){
   const failure=signal?.aborted?new ApiError('cancelled'):timed.aborted?new ApiError('timeout'):error instanceof ApiError?error:new ApiError('proxy-unavailable',httpStatus);
   this.remember({id,route:path,at,status:'error',latencyMs:Math.round(performance.now()-started),...(httpStatus!==undefined?{httpStatus}:{}),code:failure.code,...(failure.diagnostic?{diagnostic:failure.diagnostic}:{})});throw failure;
  }
 }
 async configure(config:AiConfig,keys:Record<string,string>={},clearKeys=false,section:'all'|'speech'|'intent'='all'){
  const safe=structuredClone(config);safe.intent.model=safe.intent.model.trim();if(safe.fallback)safe.fallback.model=safe.fallback.model.trim();
  const trimmed=Object.fromEntries(Object.entries(keys).map(([id,key])=>[id,key.trim()]));
  if(Object.values(trimmed).some(key=>/[\r\n]/.test(key)||key.length>512||/^(Bearer\s|Authorization\s*[:=]|api-subscription-key\s*[:=])/i.test(key)))throw new ApiError('invalid-key-format');
  const data=await this.call('/config',{config:safe,keys:trimmed,clearKeys,...(section!=='all'?{section}:{})}) as Pick<SessionInfo,'credentials'|'credentialSources'> & {config?:AiConfig};this.config=data.config??(section==='speech'?{...this.config,stt:safe.stt}:section==='intent'?{...this.config,intent:safe.intent,fallback:safe.fallback}:safe);this.credentialState(data);this.changed();
 }
 async disconnect(){try{await this.call('/session',undefined,undefined,true,'DELETE');}finally{this.csrf='';this.credentials={};this.credentialSources={};this.expiresAt=undefined;this.changed();}}
 preferences():VoicePreferences{return this.config;}
 report(){return {version:1,generatedAt:new Date().toISOString(),intent:{provider:this.config.intent.provider,model:this.config.intent.model,format:this.config.intent.format},speech:{provider:'sarvam',model:this.config.stt.model,enabled:this.config.stt.enabled,language:this.config.stt.autoDetect?'auto':this.config.stt.language},credentials:Object.fromEntries(Object.entries(this.credentials).map(([id,present])=>[id,{present,source:this.credentialSources[id]??'configured'}])),requests:this.trace.map(entry=>({...entry}))};}
}
export const proxy=new ProxyClient();
export class ProxyIntentProvider implements IntentProvider {
 id='ai';name='Configured intent provider';
 async classify(request:Parameters<IntentProvider['classify']>[0],signal?:AbortSignal):Promise<IntentResult>{
  const started=performance.now();try{
   let result=await proxy.call('/intent',request,signal) as IntentResult;
   try{parseIntent(result.raw);}catch{result=await proxy.call('/intent',{...request,context:{...request.context,repair:'Return only a schema-valid action plan. The previous response failed strict runtime validation.'}},signal) as IntentResult;parseIntent(result.raw);}
   proxy.last=result;return result;
  }catch(error){proxy.last={error:error instanceof ApiError?error.code:'invalid-response',latencyMs:Math.round(performance.now()-started)};throw error instanceof ApiError?error:new ApiError('invalid-response',undefined,{stage:'schema-validation',provider:proxy.config.intent.provider,model:proxy.config.intent.model});}
 }
 async testConnection(signal?:AbortSignal){return await proxy.call('/test',{target:'intent'},signal) as {ok:boolean;latencyMs:number};}
}
export class SarvamProxyStt implements SttProvider {
 async transcribe(audio:Blob,_options:{model:string;language:string;mode:string},signal?:AbortSignal){
  const started=performance.now(),form=new FormData();
  try{audio=await microphoneWav(audio);}catch{throw new ApiError('invalid-audio');}
  if(signal?.aborted)throw new ApiError('cancelled');
  form.set('file',audio,audio.type==='audio/wav'?'utterance.wav':'utterance.webm');
  try{const result=await proxy.call('/stt',form,signal) as {transcript:string;language:string|null;latencyMs:number};proxy.last={raw:null,provider:'sarvam-stt',model:proxy.config.stt.model,latencyMs:result.latencyMs};return result;}
  catch(error){proxy.last={error:error instanceof ApiError?error.code:'request-failed',latencyMs:Math.round(performance.now()-started)};throw error;}
 }
}
export const intentProvider=new ProxyIntentProvider();
export { intentRequest };
