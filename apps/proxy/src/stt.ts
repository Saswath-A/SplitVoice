import { providerFetch,readProviderJson } from './providers.ts';
import { ProviderError,type Fetch,type AiConfig } from './types.ts';
export interface SpeechToTextProvider { transcribe(audio:Blob,options:AiConfig['stt'],signal?:AbortSignal):Promise<{transcript:string;language:string|null;latencyMs:number}> }
export class SarvamStt implements SpeechToTextProvider {
 key:string;fetcher:Fetch;constructor(key:string,fetcher:Fetch=fetch){this.key=key;this.fetcher=fetcher;}
 async transcribe(audio:Blob,options:AiConfig['stt'],signal?:AbortSignal) {
  if(!this.key)throw new ProviderError('credentials-required',401);
  if(audio.size===0||audio.size>8*1024*1024||!/^audio\/(webm|ogg|opus|mp4|mpeg|wav|x-wav|flac|aac)(?:;|$)/i.test(audio.type))throw new ProviderError('invalid-audio',400);
  const formats:Record<string,string>={'audio/webm':'webm','audio/ogg':'ogg','audio/opus':'opus','audio/mp4':'m4a','audio/mpeg':'mp3','audio/wav':'wav','audio/x-wav':'wav','audio/flac':'flac','audio/aac':'aac'};
  const form=new FormData(),extension=formats[audio.type.split(';')[0]!.toLowerCase()]!;
  form.append('file',audio,`utterance.${extension}`);form.set('model',options.model);form.set('language_code',options.autoDetect?'unknown':options.language);form.set('mode',options.mode);
  const started=Date.now(),response=await providerFetch('https://api.sarvam.ai/speech-to-text',{method:'POST',headers:{'api-subscription-key':this.key},body:form},45000,signal,this.fetcher);
  const data=await readProviderJson(response,signal) as {transcript?:unknown;language_code?:unknown};
  if(typeof data.transcript!=='string'||data.transcript.length>8000)throw new ProviderError('invalid-response',502);
  return {transcript:data.transcript,language:typeof data.language_code==='string'?data.language_code:null,latencyMs:Date.now()-started};
 }
 async testConnection(options:AiConfig['stt'],signal?:AbortSignal) {
  const buffer=Buffer.alloc(44+32000);buffer.write('RIFF',0);buffer.writeUInt32LE(buffer.length-8,4);buffer.write('WAVEfmt ',8);buffer.writeUInt32LE(16,16);buffer.writeUInt16LE(1,20);buffer.writeUInt16LE(1,22);buffer.writeUInt32LE(16000,24);buffer.writeUInt32LE(32000,28);buffer.writeUInt16LE(2,32);buffer.writeUInt16LE(16,34);buffer.write('data',36);buffer.writeUInt32LE(32000,40);
  const r=await this.transcribe(new Blob([buffer],{type:'audio/wav'}),options,signal);return {ok:true,latencyMs:r.latencyMs};
 }
}
