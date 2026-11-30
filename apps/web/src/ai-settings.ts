import {settings} from './data.js';
import {proxy,initialConfig,ApiError,type AiConfig} from './ai-client.js';
let loading:Promise<void>|undefined;
export function loadAiSettings(){
 return loading??=(async()=>{
 const saved=await settings.get('aiConfig');if(saved){try{proxy.config=cleanConfig(JSON.parse(saved.value));}catch{proxy.config=structuredClone(initialConfig);}}
 try{const info=await proxy.session();if(saved)await proxy.configure(proxy.config);else proxy.config=info.config;}catch{/* Manual use and local rules do not depend on the proxy. */}
 })().finally(()=>{loading=undefined;});
}
export function cleanConfig(value:AiConfig):AiConfig {
 const c=structuredClone(value);
 for(const p of [c.intent,c.fallback])if(p?.baseUrl){const u=new URL(p.baseUrl);if(u.username||u.password||u.search||u.hash)throw new ApiError('untrusted-endpoint');}
 const pick=(p:AiConfig['intent'])=>({provider:p.provider,model:p.model.trim(),format:p.format,timeoutMs:p.timeoutMs,...(p.baseUrl?{baseUrl:p.baseUrl.trim()}:{})});
 return {intent:pick(c.intent),fallback:c.fallback?pick(c.fallback):null,stt:{enabled:c.stt.enabled,model:c.stt.model,language:c.stt.language,autoDetect:c.stt.autoDetect,mode:c.stt.mode},previewFirst:c.previewFirst,instantLimit:c.instantLimit,selfName:c.selfName,groupAliases:c.groupAliases};
}
