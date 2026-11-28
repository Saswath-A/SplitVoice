export const providerIds=['gemini','groq','openai','openrouter','sarvam','anthropic','mistral','ollama','custom'] as const;
export type ProviderId=typeof providerIds[number];
export type ProviderConfig={provider:ProviderId;model:string;baseUrl?:string;format:'json'|'schema'|'tool';timeoutMs:number};
export type AiConfig={intent:ProviderConfig;fallback:ProviderConfig|null;stt:{enabled:boolean;model:'saaras:v4'|'saaras:v3';language:string;autoDetect:boolean;mode:'transcribe'|'codemix'|'translit'};previewFirst:boolean;instantLimit:string;selfName:string;groupAliases:Record<string,string[]>};
export type IntentRequest={transcript:string;context:Record<string,unknown>;schema:Record<string,unknown>;actions:{id:string;description:string;examples:string[]}[]};
export type IntentResult={raw:unknown;provider:string;model:string;latencyMs:number;usage?:{inputTokens?:number;outputTokens?:number;cost?:number;currency?:string};fallback?:boolean};
export interface IntentProvider {id:ProviderId;name:string;classify(request:IntentRequest,signal?:AbortSignal):Promise<IntentResult>;testConnection(signal?:AbortSignal):Promise<{ok:boolean;latencyMs:number}>}
export type Fetch=typeof globalThis.fetch;
export class ProviderError extends Error {
  code:string; status:number; retryable:boolean; upstreamStatus:number|undefined;
  constructor(code:string,status=502,retryable=false,upstreamStatus?:number){super(code);this.code=code;this.status=status;this.retryable=retryable;this.upstreamStatus=upstreamStatus;}
}
