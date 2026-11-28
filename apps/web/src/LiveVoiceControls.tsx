import {useEffect,useRef,useState} from 'react';
import {SarvamLiveTranscriber} from './live-transcriber.js';
import type {RecordingState} from './recorder.js';
import {diagnose} from './ai-errors.js';
import {t} from './locale.js';

export function LiveVoiceControls({transcript,busy,change,onActive,onFinal}:{transcript:string;busy:boolean;change:(s:string)=>void;onActive?:(active:boolean)=>void;onFinal?:(text:string)=>void}){
 const [state,setState]=useState<RecordingState>('idle'),[seconds,setSeconds]=useState(0),[error,setError]=useState<ReturnType<typeof diagnose>>();
 const speech=useRef<SarvamLiveTranscriber|undefined>(undefined),base=useRef(''),callbacks=useRef({change,onActive,onFinal}),started=useRef(0);
 callbacks.current={change,onActive,onFinal};
 useEffect(()=>{
  speech.current=new SarvamLiveTranscriber({onState:next=>{setState(next);callbacks.current.onActive?.(['requesting','recording','processing'].includes(next));if(next==='recording'){started.current=Date.now();setSeconds(0);}},onText:text=>callbacks.current.change(text),onComplete:text=>{callbacks.current.change(text);callbacks.current.onFinal?.(text);},onError:failure=>{callbacks.current.change(base.current);setError(diagnose(failure));}},Boolean(onFinal));
  return()=>{speech.current?.cancel();};
 },[]);
 useEffect(()=>{if(busy)speech.current?.cancel();},[busy]);
 useEffect(()=>{if(state!=='recording')return;const timer=setInterval(()=>setSeconds(Math.floor((Date.now()-started.current)/1000)),250);return()=>clearInterval(timer);},[state]);
 const active=['requesting','recording','processing'].includes(state);
 return <section className="voice-controls live-voice" aria-label={t('liveTitle')}>
  <div className="live-heading"><h3>{t('liveTitle')}</h3><span className="live-format">{t('liveFormat')}</span></div>
  <p className="muted">{t('liveHelp')}</p><div className="actions">
   {state==='recording'?<button type="button" className="primary" onClick={()=>speech.current?.stop()}>{t('liveStop')}</button>:<button type="button" className="mic-button" disabled={busy||active} onClick={()=>{base.current=transcript;setError(undefined);void speech.current?.start();}}>{t('liveStart')}</button>}
   {active&&<button type="button" onClick={()=>{speech.current?.cancel();change(base.current);}}>{t('voiceCancel')}</button>}
  </div>
  <p role="status">{state==='recording'?t('liveRecording',{seconds}):state==='processing'?t('liveFinishing'):state==='requesting'?t('liveConnecting'):t('liveReady')}</p>
  {active&&<p className="live-caption" aria-live="polite" aria-atomic="true">{transcript||t('liveWaiting')}</p>}
  {error&&<div role="alert"><strong>{error.title}</strong><p>{error.fix}</p>{error.diagnostic&&<dl><dt>{t('studioStage')}</dt><dd>{error.diagnostic.stage??t('studioStepTranscribe')}</dd><dt>{t('aiProvider')}</dt><dd>{error.diagnostic.provider??'sarvam'}</dd><dt>{t('aiModel')}</dt><dd>{error.diagnostic.model??'saaras:v4'}</dd>{error.diagnostic.upstreamStatus!==undefined&&<><dt>{t('studioUpstream')}</dt><dd>{error.diagnostic.upstreamStatus}</dd></>}</dl>}{error.diagnostic?.requestId&&<p>{t('liveRequest',{id:error.diagnostic.requestId})}</p>}<code>{error.code}</code></div>}
  <p className="muted">{t('voicePrivacy')}</p>
 </section>;
}
