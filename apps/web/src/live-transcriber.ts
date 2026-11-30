import {ApiError,proxy,type ApiDiagnostic} from './ai-client.js';
import {Pcm16Encoder} from './pcm.js';
import type {RecordingState} from './recorder.js';

export class LiveTranscript {
 private parts=new Map<number,{text:string;final:boolean}>();
 update(index:number,text:string,final:boolean){if(this.parts.get(index)?.final)return this.text;this.parts.set(index,{text,final});return this.text;}
 get text(){return [...this.parts.entries()].sort(([a],[b])=>a-b).map(([,p])=>p.text).join(' ').trim();}
 get finalized(){return [...this.parts.entries()].sort(([a],[b])=>a-b).filter(([,p])=>p.final).map(([,p])=>p.text).join(' ').trim();}
 get pending(){return [...this.parts.values()].some(p=>!p.final);}
}
export interface LiveSpeechProvider {start():Promise<void>;stop():void;cancel():void;}
type Callbacks={onState:(state:RecordingState)=>void;onText:(text:string)=>void;onComplete:(text:string)=>void;onError:(error:ApiError)=>void;onLanguage?:(language:string|null)=>void};
export class SarvamLiveTranscriber implements LiveSpeechProvider {
 private socket:WebSocket|undefined;private stream:MediaStream|undefined;private context:AudioContext|undefined;private node:AudioWorkletNode|undefined;private source:MediaStreamAudioSourceNode|undefined;private mute:GainNode|undefined;
 private timer:ReturnType<typeof setTimeout>|undefined;private opening:ReturnType<typeof setTimeout>|undefined;private generation=0;private active=false;private finishing=false;private transcript=new LiveTranscript();private encoder:Pcm16Encoder|undefined;private abort:AbortController|undefined;private detectedLang:string|null=null;
 constructor(private readonly callbacks:Callbacks,private readonly finishOnTurn=false){}
 async start(){
  if(this.active)return;this.active=true;this.finishing=false;this.transcript=new LiveTranscript();const generation=++this.generation;this.callbacks.onState('requesting');
  try{
   if(!navigator.mediaDevices?.getUserMedia||typeof AudioContext==='undefined'||typeof AudioWorkletNode==='undefined')throw new ApiError('microphone-unsupported');
   // Create/resume audio during the user gesture, before asynchronous permissions/network work.
   const context=new AudioContext();this.context=context;await context.resume();if(generation!==this.generation)return;
   const stream=await navigator.mediaDevices.getUserMedia({audio:{channelCount:1,echoCancellation:true,noiseSuppression:true}});
   if(generation!==this.generation){stream.getTracks().forEach(track=>track.stop());return;}this.stream=stream;
   this.abort=new AbortController();await proxy.session(this.abort.signal);if(generation!==this.generation)return;
   if(!proxy.config.stt.enabled)throw new ApiError('voice-disabled');
   await context.audioWorklet.addModule('/pcm-capture.js');if(generation!==this.generation)return;
   const url=new URL('/api/stt/live',location.href);url.protocol=location.protocol==='https:'?'wss:':'ws:';
   const socket=new WebSocket(url,['splitvoice-live',`csrf.${proxy.csrf}`]);this.socket=socket;
   this.opening=setTimeout(()=>this.fail(new ApiError('timeout')),20000);
   socket.onerror=()=>{if(generation===this.generation)this.fail(new ApiError('stream-connection'));};
   socket.onclose=()=>{if(generation===this.generation)this.fail(new ApiError('stream-interrupted'));};
   socket.onmessage=event=>{
    if(generation!==this.generation)return;
    try{
     const value=JSON.parse(event.data as string) as Record<string,unknown>;
     if(value.event==='error'){throw new ApiError(typeof value.code==='string'?value.code:'invalid-response',typeof value.status==='number'?value.status:undefined,value.diagnostic as ApiDiagnostic|undefined);}
     if(value.event==='ready'&&!this.encoder){
      clearTimeout(this.opening);this.encoder=new Pcm16Encoder(context.sampleRate,frame=>{if(socket.readyState!==WebSocket.OPEN||socket.bufferedAmount>64000){this.fail(new ApiError('stream-interrupted'));return;}socket.send(frame);});
      this.node=new AudioWorkletNode(context,'splitvoice-pcm');this.node.port.onmessage=e=>{if(generation===this.generation&&!this.finishing)this.encoder?.push(e.data as Float32Array);};
      this.source=context.createMediaStreamSource(stream);this.mute=context.createGain();this.mute.gain.value=0;this.source.connect(this.node);this.node.connect(this.mute);this.mute.connect(context.destination);
      this.callbacks.onState('recording');this.timer=setTimeout(()=>this.stop(),10*60000-5000);
     }else if(value.event==='transcript.partial'||value.event==='transcript.final'){
      if(typeof value.text!=='string'||!Number.isInteger(value.utterance_idx)||Number(value.utterance_idx)<0||value.text.length>8000)throw new ApiError('invalid-response');
      if(typeof value.language==='string'&&value.language.trim()){this.detectedLang=value.language.trim();this.callbacks.onLanguage?.(this.detectedLang);}
      const text=this.transcript.update(Number(value.utterance_idx),value.text,value.event==='transcript.final');if(text.length>8000)throw new ApiError('response-too-large');this.callbacks.onText(text);if(value.event==='transcript.final'&&this.finishOnTurn&&!this.finishing)this.stop();
     }else if(value.event==='done'){
      if(this.transcript.pending)throw new ApiError('stream-incomplete');const text=this.transcript.finalized;const lang=this.detectedLang;this.cleanup();if(!text){this.callbacks.onState('error');this.callbacks.onError(new ApiError('no-speech'));return;}this.callbacks.onLanguage?.(lang);this.callbacks.onState('idle');this.callbacks.onComplete(text);
     }
    }catch(error){this.fail(error instanceof ApiError?error:new ApiError('invalid-response'));}
   };
  }catch(error){if(generation===this.generation)this.fail(error instanceof ApiError?error:new ApiError(error instanceof DOMException&&error.name==='NotAllowedError'?'microphone-denied':'microphone-failed'));}
 }
 stop(){if(!this.active||this.finishing)return;if(this.socket?.readyState!==WebSocket.OPEN||!this.encoder){this.cancel();return;}this.encoder.flush();if(!this.active||!this.socket)return;this.finishing=true;this.releaseAudio();this.callbacks.onState('processing');this.socket.send('end');clearTimeout(this.opening);this.opening=setTimeout(()=>this.fail(new ApiError('timeout')),22000);}
 cancel(){this.cleanup();this.callbacks.onState('idle');}
 private fail(error:ApiError){if(!this.active)return;this.cleanup();this.callbacks.onState('error');this.callbacks.onError(error);}
 private releaseAudio(){clearTimeout(this.timer);this.node?.disconnect();if(this.node)this.node.port.onmessage=null;this.node?.port.close();this.source?.disconnect();this.mute?.disconnect();this.stream?.getTracks().forEach(track=>track.stop());this.stream=undefined;if(this.context)void this.context.close().catch(()=>{});this.context=undefined;this.node=undefined;this.source=undefined;this.mute=undefined;}
 private cleanup(){this.generation++;this.active=false;this.finishing=false;clearTimeout(this.opening);this.abort?.abort();this.abort=undefined;this.releaseAudio();if(this.socket){this.socket.onmessage=null;this.socket.onclose=null;this.socket.onerror=null;this.socket.close();}this.socket=undefined;this.encoder=undefined;}
}
