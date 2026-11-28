import { intentRequest, parseIntent, type IntentProvider, type IntentResult, type SttProvider, type VoicePreferences } from '@splitvoice/shared';
import type { AiConfig } from '../../proxy/src/types.js';
export type { AiConfig };
export {providerIds as providers} from '../../proxy/src/types.js';
export class ApiError extends Error { code:string; constructor(code:string){super(code);this.code=code;} }
export const initialConfig:AiConfig={intent:{provider:'groq',model:'',format:'json',timeoutMs:20000},fallback:null,stt:{enabled:false,model:'saaras:v4',language:'en-IN',autoDetect:true,mode:'codemix'},previewFirst:true,instantLimit:'1000',selfName:'',groupAliases:{}};
class ProxyClient {
 csrf='';config:AiConfig=structuredClone(initialConfig);credentials:Record<string,boolean>={};last:IntentResult|{error:string;latencyMs:number}|undefined;
 async session(signal?:AbortSignal){const data=await this.call('/session',undefined,signal,false,'POST') as {csrf:string;config:AiConfig;credentials:Record<string,boolean>};this.csrf=data.csrf;this.credentials=data.credentials;return data;}
 async call(path:string,body:unknown,signal?:AbortSignal,auth=true,method?:string):Promise<unknown> {
  if(auth&&!this.csrf)await this.session(signal);
  const headers:Record<string,string>={};if(auth)headers['x-splitvoice-csrf']=this.csrf;
  if(body!==undefined&&!(body instanceof FormData))headers['content-type']='application/json';
  try {
   const response=await fetch(`/api${path}`,{method:method??(body===undefined?'GET':'POST'),credentials:'same-origin',headers,...(body!==undefined?{body:body instanceof FormData?body:JSON.stringify(body)}:{}),...(signal?{signal}:{}),cache:'no-store'});
   const data=await response.json() as {error?:{code?:string}};
   if(!response.ok)throw new ApiError(data.error?.code??'request-failed');return data;
  }catch(error){if(signal?.aborted)throw new ApiError('cancelled');if(error instanceof ApiError)throw error;throw new ApiError('proxy-unavailable');}
 }
 async configure(config:AiConfig,keys:Record<string,string>={},clearKeys=false){const data=await this.call('/config',{config,keys,clearKeys}) as {credentials:Record<string,boolean>};this.config=structuredClone(config);this.credentials=data.credentials;}
 async disconnect(){try{await this.call('/session',undefined,undefined,true,'DELETE');}finally{this.csrf='';this.credentials={};}}
 preferences():VoicePreferences{return this.config;}
}
export const proxy=new ProxyClient();
export class ProxyIntentProvider implements IntentProvider {
 id='ai';name='Configured intent provider';
 async classify(request:Parameters<IntentProvider['classify']>[0],signal?:AbortSignal):Promise<IntentResult>{
  const started=performance.now();try{
   let result=await proxy.call('/intent',request,signal) as IntentResult;
   try{parseIntent(result.raw);}catch{result=await proxy.call('/intent',{...request,context:{...request.context,repair:'Return only a schema-valid action plan. The previous response failed strict runtime validation.'}},signal) as IntentResult;parseIntent(result.raw);}
   proxy.last=result;return result;
  }catch(error){proxy.last={error:error instanceof ApiError?error.code:'invalid-response',latencyMs:Math.round(performance.now()-started)};throw error;}
 }
 async testConnection(signal?:AbortSignal){return await proxy.call('/test',{target:'intent'},signal) as {ok:boolean;latencyMs:number};}
}
export class SarvamProxyStt implements SttProvider {
 async transcribe(audio:Blob,_options:{model:string;language:string;mode:string},signal?:AbortSignal){
  const started=performance.now(),form=new FormData();form.set('file',audio,'utterance.webm');
  try{const result=await proxy.call('/stt',form,signal) as {transcript:string;language:string|null;latencyMs:number};proxy.last={raw:null,provider:'sarvam-stt',model:proxy.config.stt.model,latencyMs:result.latencyMs};return result;}
  catch(error){proxy.last={error:error instanceof ApiError?error.code:'request-failed',latencyMs:Math.round(performance.now()-started)};throw error;}
 }
}
export const intentProvider=new ProxyIntentProvider();
export { intentRequest };
