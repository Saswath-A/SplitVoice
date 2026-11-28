import { ProviderError,providerIds,type ProviderId,type ProviderConfig,type AiConfig } from './types.ts';
export const builtins:Record<ProviderId,string>={gemini:'https://generativelanguage.googleapis.com/v1beta',groq:'https://api.groq.com/openai/v1',openai:'https://api.openai.com/v1',openrouter:'https://openrouter.ai/api/v1',sarvam:'https://api.sarvam.ai/v1',anthropic:'https://api.anthropic.com/v1',mistral:'https://api.mistral.ai/v1',ollama:'http://localhost:11434',custom:''};
export const keyEnv:Record<ProviderId,string>={gemini:'GEMINI_API_KEY',groq:'GROQ_API_KEY',openai:'OPENAI_API_KEY',openrouter:'OPENROUTER_API_KEY',sarvam:'SARVAM_API_KEY',anthropic:'ANTHROPIC_API_KEY',mistral:'MISTRAL_API_KEY',ollama:'OLLAMA_API_KEY',custom:'CUSTOM_API_KEY'};
export function endpoint(config:ProviderConfig,env:NodeJS.ProcessEnv=process.env):string {
  const raw=config.provider==='ollama'?(config.baseUrl||env.OLLAMA_BASE_URL||builtins.ollama):config.provider==='custom'?config.baseUrl:builtins[config.provider];
  let url:URL;try{url=new URL(raw??'');}catch{throw new ProviderError('untrusted-endpoint',400);}
  if(url.username||url.password||url.search||url.hash)throw new ProviderError('untrusted-endpoint',400);
  if(config.provider==='ollama') {if(!['localhost','127.0.0.1','[::1]'].includes(url.hostname)||!['http:','https:'].includes(url.protocol))throw new ProviderError('untrusted-endpoint',400);}
  else if(config.provider==='custom') {
    const trusted=(env.TRUSTED_CUSTOM_ENDPOINTS??'').split(',').map(s=>s.trim().replace(/\/$/,''));
    if(!trusted.includes(url.href.replace(/\/$/,''))||!['https:','http:'].includes(url.protocol)||(url.protocol==='http:'&&!['localhost','127.0.0.1','[::1]'].includes(url.hostname)))throw new ProviderError('untrusted-endpoint',400);
  } else if(url.protocol!=='https:')throw new ProviderError('untrusted-endpoint',400);
  return url.href.replace(/\/$/,'');
}
export const defaultConfig=(environment:NodeJS.ProcessEnv=process.env):AiConfig=>({intent:{provider:(providerIds.includes(environment.DEFAULT_INTENT_PROVIDER as ProviderId)?environment.DEFAULT_INTENT_PROVIDER:'groq') as ProviderId,model:environment.DEFAULT_INTENT_MODEL??'openai/gpt-oss-20b',format:'json',timeoutMs:20000},fallback:null,stt:{enabled:Boolean(environment.SARVAM_API_KEY?.trim()),model:'saaras:v4',language:'en-IN',autoDetect:true,mode:'codemix'},previewFirst:true,instantLimit:'1000',selfName:'',groupAliases:{}});
function object(v:unknown):Record<string,unknown>{if(!v||typeof v!=='object'||Array.isArray(v))throw new ProviderError('invalid-config',400);return v as Record<string,unknown>;}
function keys(o:Record<string,unknown>,allowed:string[]){if(Object.keys(o).some(k=>!allowed.includes(k)))throw new ProviderError('invalid-config',400);}
export function validateProvider(value:unknown):ProviderConfig {
 const v=object(value);keys(v,['provider','model','baseUrl','format','timeoutMs']);
 if(!providerIds.includes(v.provider as ProviderId)||typeof v.model!=='string'||v.model.length>200||/[\r\n]/.test(v.model)||!['json','schema','tool'].includes(String(v.format))||!Number.isInteger(v.timeoutMs)||Number(v.timeoutMs)<1000||Number(v.timeoutMs)>120000||v.baseUrl!==undefined&&typeof v.baseUrl!=='string')throw new ProviderError('invalid-config',400);
 const c={...v,model:(v.model as string).trim(),...(typeof v.baseUrl==='string'?{baseUrl:v.baseUrl.trim()}:{} )} as unknown as ProviderConfig;if(c.provider==='ollama'&&c.format==='tool')throw new ProviderError('unsupported-format',400);if(c.baseUrl&&c.provider!=='custom'&&c.provider!=='ollama')throw new ProviderError('untrusted-endpoint',400);endpoint(c);return c;
}
export function validateConfig(value:unknown):AiConfig {
 const v=object(value);keys(v,['intent','fallback','stt','previewFirst','instantLimit','selfName','groupAliases']);
 const intent=validateProvider(v.intent),fallback=v.fallback===null?null:validateProvider(v.fallback),s=object(v.stt);keys(s,['enabled','model','language','autoDetect','mode']);
 if(typeof s.enabled!=='boolean'||!['saaras:v4','saaras:v3'].includes(String(s.model))||typeof s.autoDetect!=='boolean'||!['transcribe','codemix','translit'].includes(String(s.mode))||typeof s.language!=='string'||!/^[a-z]{2,3}-IN$/.test(s.language)||typeof v.previewFirst!=='boolean'||typeof v.instantLimit!=='string'||v.instantLimit.length>32||!/^\d+(?:\.\d{1,2})?$/.test(v.instantLimit)||typeof v.selfName!=='string'||v.selfName.length>100)throw new ProviderError('invalid-config',400);
 const aliases=object(v.groupAliases);if(Object.entries(aliases).some(([id,a])=>['__proto__','constructor','prototype'].includes(id)||!Array.isArray(a)||a.length>10||a.some(n=>typeof n!=='string'||n.length>100)))throw new ProviderError('invalid-config',400);
 return {intent,fallback,stt:s as AiConfig['stt'],previewFirst:v.previewFirst,instantLimit:v.instantLimit,selfName:v.selfName,groupAliases:aliases as Record<string,string[]>};
}
export function validateRequest(value:unknown):import('./types.ts').IntentRequest {
 const v=object(value);keys(v,['transcript','context','schema','actions']);
 if(typeof v.transcript!=='string'||!v.transcript.trim()||v.transcript.length>8000||!Array.isArray(v.actions)||v.actions.length>80||v.actions.some(a=>!a||typeof a!=='object'||typeof a.id!=='string'||typeof a.description!=='string'||!Array.isArray(a.examples)))throw new ProviderError('invalid-request',400);
 object(v.context);object(v.schema);return v as unknown as import('./types.ts').IntentRequest;
}
