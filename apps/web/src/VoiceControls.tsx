import { useEffect,useRef,useState } from 'react';
import { MicrophoneRecorder,type RecordingState } from './recorder.js';
import { ApiError,proxy,SarvamProxyStt } from './ai-client.js';
import { t } from './locale.js';
export function VoiceControls({transcript,busy,change}:{transcript:string;busy:boolean;change:(s:string)=>void}){
 const [state,setState]=useState<RecordingState>('idle'),[seconds,setSeconds]=useState(0),[error,setError]=useState('');
 const abort=useRef<AbortController|undefined>(undefined),recorder=useRef<MicrophoneRecorder|undefined>(undefined),started=useRef(0);
 useEffect(()=>{
  recorder.current=new MicrophoneRecorder({onState:s=>{setState(s);if(s==='recording'){started.current=Date.now();setSeconds(0);}},onError:code=>setError(t('aiError',{code})),onAudio:audio=>{
   const current=new AbortController();abort.current=current;void new SarvamProxyStt().transcribe(audio,proxy.config.stt,current.signal).then(r=>{if(current.signal.aborted)return;change(r.transcript);setState('idle');}).catch(e=>{if(e instanceof ApiError&&e.code==='cancelled')return;setError(t('aiError',{code:e instanceof ApiError?e.code:'request-failed'}));setState('error');});
  }});
  return()=>{abort.current?.abort();recorder.current?.cancel();};
 },[change]);
 useEffect(()=>{if(busy){abort.current?.abort();recorder.current?.cancel();setState('idle');}},[busy]);
 useEffect(()=>{if(state!=='recording')return;const id=setInterval(()=>setSeconds(Math.floor((Date.now()-started.current)/1000)),250);return()=>clearInterval(id);},[state]);
 const cancel=()=>{abort.current?.abort();recorder.current?.cancel();setState('idle');};
 return <div className="voice-controls">
  <p className="muted">{t('voicePrivacy')}</p><div className="actions">
   {state==='recording'?<button type="button" className="primary" onClick={()=>recorder.current?.stop()}>{t('voiceStop')}</button>:<button type="button" className="mic-button" disabled={busy||state==='requesting'||state==='processing'} onClick={()=>{setError('');if(!proxy.config.stt.enabled){setError(t('voiceNotConfigured'));return;}void recorder.current?.start();}}>{t('voiceStart')}</button>}
   {(state==='recording'||state==='requesting'||state==='processing')&&<button type="button" onClick={cancel}>{t('voiceCancel')}</button>}
  </div>
  <p role="status">{state==='recording'?t('voiceRecording',{seconds}):state==='processing'?t('voiceProcessing'):state==='requesting'?t('voiceRequesting'):transcript?t('voiceEdit'):t('voiceReady')}</p>
  {error&&<p role="alert">{error}</p>}
 </div>;
}
