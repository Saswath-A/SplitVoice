export type RecordingState='idle'|'requesting'|'recording'|'processing'|'error';
export class MicrophoneRecorder {
 private recorder:MediaRecorder|undefined;private stream:MediaStream|undefined;private chunks:Blob[]=[];private timer:ReturnType<typeof setTimeout>|undefined;private cancelled=false;private requesting=false;private generation=0;
 onState:(state:RecordingState)=>void;onAudio:(blob:Blob)=>void;onError:(code:string)=>void;
 constructor(callbacks:{onState:(s:RecordingState)=>void;onAudio:(b:Blob)=>void;onError:(c:string)=>void}){this.onState=callbacks.onState;this.onAudio=callbacks.onAudio;this.onError=callbacks.onError;}
 async start(){
  if(this.recorder||this.stream||this.requesting)return;this.requesting=true;const generation=++this.generation;this.cancelled=false;this.onState('requesting');
  if(!navigator.mediaDevices?.getUserMedia||typeof MediaRecorder==='undefined'){this.onState('error');this.onError('microphone-unsupported');this.requesting=false;return;}
  try{
   const stream=await navigator.mediaDevices.getUserMedia({audio:true});this.requesting=false;
   if(this.cancelled||generation!==this.generation){stream.getTracks().forEach(t=>t.stop());return;}
   this.stream=stream;this.chunks=[];
   const mime=['audio/webm;codecs=opus','audio/ogg;codecs=opus','audio/mp4'].find(t=>MediaRecorder.isTypeSupported(t));
   this.recorder=new MediaRecorder(stream,mime?{mimeType:mime}:undefined);
   this.recorder.ondataavailable=e=>{if(generation===this.generation&&!this.cancelled&&e.data.size)this.chunks.push(e.data);};
   this.recorder.onerror=()=>{if(generation!==this.generation)return;this.cancel();this.onState('error');this.onError('microphone-failed');};
   this.recorder.onstop=()=>{
    if(generation!==this.generation)return;
    const type=this.recorder?.mimeType??mime??'audio/webm',blob=new Blob(this.chunks,{type});this.cleanup();
    if(this.cancelled){this.onState('idle');return;}if(blob.size===0){this.onState('error');this.onError('empty-audio');return;}
    this.onState('processing');this.onAudio(blob);
   };
   this.recorder.start();this.onState('recording');this.timer=setTimeout(()=>this.stop(),28000);
  }catch(error){this.requesting=false;if(generation!==this.generation)return;this.cleanup();this.onState('error');this.onError(error instanceof DOMException&&error.name==='NotAllowedError'?'microphone-denied':'microphone-failed');}
 }
 // Let MediaRecorder deliver its final audio before cleanup stops the tracks.
 stop(){if(this.recorder?.state==='recording')this.recorder.stop();}
 cancel(){this.requesting=false;this.cancelled=true;this.generation++;if(this.recorder?.state==='recording')this.recorder.stop();this.cleanup();this.onState('idle');}
 private cleanup(){if(this.timer)clearTimeout(this.timer);this.timer=undefined;this.stream?.getTracks().forEach(t=>t.stop());this.stream=undefined;this.recorder=undefined;this.chunks=[];}
}
