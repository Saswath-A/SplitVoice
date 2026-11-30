import './studio.css';
import {useEffect,useRef,useState} from 'react';
import {VoiceActionEngine,type Group,type IntentResult,type VoiceResult} from '@splitvoice/shared';
import {proxy,initialConfig,intentProvider,intentRequest,SarvamProxyStt,ApiError,type AiConfig} from './ai-client.js';
import {loadAiSettings,cleanConfig} from './ai-settings.js';
import {SpeechSettings,IntentSettings,LedgerPreferences} from './ProviderSettings.js';
import {MicrophoneRecorder,type RecordingState} from './recorder.js';
import {LiveVoiceControls} from './LiveVoiceControls.js';
import {actions,store,settings,actionRuntime,readSnapshot} from './data.js';
import {ResultData} from './CommandPanel.js';
import {amount} from './format.js';
import {diagnose} from './ai-errors.js';
import {t,type MessageKey} from './locale.js';
export type DiagnosticReview={id:string;input:string;raw:unknown;selections:Record<string,string>};
type Props={group?:Group;identity:string;onReview:(review:DiagnosticReview)=>void;onExit?:()=>void};
const stepKeys=['studioStepConnect','studioStepTranscribe','studioStepClassify','studioStepReview'] as const;
const sourceKey:Record<string,MessageKey>={session:'studioSourceSession',environment:'studioSourceEnvironment',configured:'studioSourceConfigured',missing:'studioSourceMissing'};
export function VoiceStudio({group,identity,onReview,onExit}:Props){
 const [step,setStep]=useState(0),[config,setConfig]=useState<AiConfig>(()=>structuredClone(proxy.config)),[keys,setKeys]=useState<Record<string,string>>({});
 const [busy,setBusy]=useState(''),[loading,setLoading]=useState(true),[failure,setFailure]=useState<unknown>(),[notice,setNotice]=useState('');
 const [connected,setConnected]=useState(false),[,render]=useState(0),[groups,setGroups]=useState<Group[]>([]);
 const [liveActive,setLiveActive]=useState(false);
 const [audio,setAudio]=useState<{blob:Blob;name:string}>(),[recording,setRecording]=useState<RecordingState>('idle'),[seconds,setSeconds]=useState(0);
 const [transcript,setTranscript]=useState(''),[speechMeta,setSpeechMeta]=useState<{language:string;latencyMs:number}>(),[intent,setIntent]=useState<IntentResult>(),[preview,setPreview]=useState<VoiceResult>();
 const [selections,setSelections]=useState<Record<string,string>>({}),[verified,setVerified]=useState<Record<string,{model:string;ok:boolean}>>({});
 const [engine]=useState(()=>new VoiceActionEngine(store,actionRuntime,()=>actions.context(),async()=>{},()=>proxy.preferences()));
 const abort=useRef<AbortController|undefined>(undefined),epoch=useRef(0),recorder=useRef<MicrophoneRecorder|undefined>(undefined),started=useRef(0),alive=useRef(true);
 const file=useRef<HTMLInputElement>(null),scope=useRef(`${group?.id??''}:${identity}`);
 useEffect(()=>proxy.subscribe(()=>render(n=>n+1)),[]);
 useEffect(()=>{
  alive.current=true;
  void (async()=>{await loadAiSettings();if(!alive.current)return;setConfig(structuredClone(proxy.config));try{await proxy.health();if(alive.current)setConnected(true);}catch(e){if(alive.current){setConnected(false);setFailure(e);}}finally{if(alive.current)setLoading(false);}})();
  void readSnapshot().then(s=>{if(alive.current)setGroups(Object.values(s.state.groups));});
  recorder.current=new MicrophoneRecorder({onState:state=>{if(alive.current){setRecording(state);if(state==='recording'){started.current=Date.now();setSeconds(0);}}},onError:code=>{if(alive.current)setFailure(new ApiError(code));},onAudio:blob=>{if(alive.current){setAudio({blob,name:t('studioRecorded')});setRecording('idle');}}});
  return()=>{alive.current=false;epoch.current++;abort.current?.abort();recorder.current?.cancel();engine.cancel();};
 },[engine]);
 useEffect(()=>{if(step!==1)recorder.current?.cancel();},[step]);
 useEffect(()=>{if(recording!=='recording')return;const timer=setInterval(()=>setSeconds(Math.floor((Date.now()-started.current)/1000)),250);return()=>clearInterval(timer);},[recording]);
 useEffect(()=>{const next=`${group?.id??''}:${identity}`;if(next!==scope.current){scope.current=next;epoch.current++;abort.current?.abort();recorder.current?.cancel();engine.sync(group?.id,identity);setBusy('');setIntent(undefined);setPreview(undefined);setSelections({});setFailure(new ApiError('context-changed'));}},[group?.id,identity,engine]);
 const update=<K extends keyof AiConfig>(key:K,value:AiConfig[K])=>{setConfig(c=>({...c,[key]:value}));if(key==='intent'||key==='stt'||key==='fallback'){setVerified({});invalidate();}};
 const keyChange=(provider:string,value:string)=>{setKeys(k=>({...k,[provider]:value}));setVerified({});};
 function invalidate(){engine.cancel();setIntent(undefined);setPreview(undefined);setSelections({});}
 function editTranscript(text:string){setTranscript(text);invalidate();}
 async function perform(label:string,work:(signal:AbortSignal)=>Promise<void>){
  if(busy)return;const current=++epoch.current,controller=new AbortController();abort.current=controller;setBusy(label);setFailure(undefined);setNotice('');
  try{await work(controller.signal);}catch(e){if(current===epoch.current&&alive.current&&!controller.signal.aborted){setFailure(e);if(label==='transcribe'||label==='classify')setVerified(v=>({...v,[label==='transcribe'?'stt':'intent']:{model:label==='transcribe'?proxy.config.stt.model:proxy.config.intent.model,ok:false}}));}}finally{if(current===epoch.current&&alive.current)setBusy('');}
 }
 async function saveConfig(section:'all'|'speech'|'intent',reset=false){
  const candidate=reset?initialConfig:section==='speech'?{...proxy.config,stt:config.stt}:section==='intent'?{...proxy.config,intent:config.intent,fallback:config.fallback}:config;
  const safe=cleanConfig(candidate);const allowed:(string|undefined)[]=section==='speech'?['sarvam']:section==='intent'?[safe.intent.provider,safe.fallback?.provider]:Object.keys(keys);
  const selected=reset?{}:Object.fromEntries(Object.entries(keys).filter(([id])=>allowed.includes(id)));
  await proxy.configure(safe,selected,reset,section);setVerified({});await settings.put({key:'aiConfig',value:JSON.stringify(cleanConfig(proxy.config))});
  setKeys(k=>Object.fromEntries(Object.entries(k).filter(([id])=>!allowed.includes(id))));
  setConfig(c=>section==='all'?structuredClone(proxy.config):section==='speech'?{...c,stt:proxy.config.stt}:{...c,intent:proxy.config.intent,fallback:proxy.config.fallback});
  setNotice(t(section==='speech'?'studioSpeechSaved':section==='intent'?'studioIntentSaved':'aiSaved'));
 }
 const save=(section:'all'|'speech'|'intent',reset=false)=>void perform('save',async()=>saveConfig(section,reset));
 const test=(target:'stt'|'intent'|'fallback')=>void perform(target,async signal=>{
  await saveConfig(target==='stt'?'speech':'intent');const model=target==='stt'?proxy.config.stt.model:(target==='fallback'?proxy.config.fallback?.model:proxy.config.intent.model)??'';
  try{const result=await proxy.call('/test',{target},signal) as {ok:boolean;latencyMs:number};setVerified(v=>({...v,[target]:{model,ok:result.ok}}));setNotice(t('aiConnected',{latency:result.latencyMs}));}
  catch(e){setVerified(v=>({...v,[target]:{model,ok:false}}));throw e;}
 });
 const speechDirty=JSON.stringify(config.stt)!==JSON.stringify(proxy.config.stt)||Boolean(keys.sarvam?.trim());
 const intentDirty=JSON.stringify(config.intent)!==JSON.stringify(proxy.config.intent)||JSON.stringify(config.fallback)!==JSON.stringify(proxy.config.fallback)||Boolean(keys[config.intent.provider]?.trim())||Boolean(config.fallback&&keys[config.fallback.provider]?.trim());
 const formProps={config,update,keys,keyChange,busy:Boolean(busy)||loading};
 const stopRequest=()=>{epoch.current++;abort.current?.abort();setBusy('');setNotice(t('studioCancelled'));engine.cancel();setPreview(undefined);};
 function discardAudio(){recorder.current?.cancel();setAudio(undefined);if(file.current)file.current.value='';setSpeechMeta(undefined);editTranscript('');}
 function upload(value:File|undefined){
  if(!value)return;setFailure(undefined);discardAudio();
  const extension=value.name.split('.').at(-1)?.toLowerCase(),types:Record<string,string>={webm:'audio/webm',wav:'audio/wav',mp3:'audio/mpeg',m4a:'audio/mp4',mp4:'audio/mp4',ogg:'audio/ogg',opus:'audio/opus',flac:'audio/flac'};
  const mime=value.type||types[extension??''];if(!mime||!/^audio\/(webm|ogg|opus|mp4|mpeg|wav|x-wav|flac|aac)(?:;|$)/i.test(mime)||value.size===0||value.size>8*1024*1024){setFailure(new ApiError('invalid-audio'));return;}
  setAudio({blob:new Blob([value],{type:mime}),name:value.name});
 }
 const transcribe=()=>void perform('transcribe',async signal=>{
  if(!audio)throw new ApiError('invalid-audio');invalidate();setSpeechMeta(undefined);setTranscript('');
  const result=await new SarvamProxyStt().transcribe(audio.blob,proxy.config.stt,signal);if(signal.aborted)return;
  setTranscript(result.transcript);setSpeechMeta({language:result.language??t('aiUnavailable'),latencyMs:result.latencyMs});if(!result.transcript.trim())throw new ApiError('no-speech');setVerified(v=>({...v,stt:{model:proxy.config.stt.model,ok:true}}));
 });
 const classify=()=>void perform('classify',async signal=>{
  invalidate();if(!transcript.trim())throw new ApiError('empty-transcript');const ctx=await actions.context();engine.sync(ctx.groupId,ctx.actor);
  let result:IntentResult;
  try{result=await intentProvider.classify(intentRequest(transcript,engine.minimalContext(ctx)),signal);}
  catch(e){try{await store.db.modelRuns.put({id:actionRuntime.key(),input:transcript,rawOutput:'',accepted:[],rejected:[{code:e instanceof ApiError?e.code:'invalid-response'}],latencyMs:proxy.last?.latencyMs??0,modelId:`${proxy.config.intent.provider}/${proxy.config.intent.model}`});}catch{/* Financial operations remain independent of diagnostics. */}throw e;}
  if(signal.aborted)return;const fresh=await actions.context();if(fresh.groupId!==ctx.groupId||fresh.actor!==ctx.actor)throw new ApiError('context-changed');setIntent(result);setVerified(v=>({...v,intent:{model:result.model,ok:true}}));
  try{await store.db.modelRuns.put({id:actionRuntime.key(),input:transcript,rawOutput:JSON.stringify(result.raw),accepted:[result.raw],rejected:[],latencyMs:result.latencyMs,modelId:`${result.provider}/${result.model}`});}catch{/* Metadata failure never authorizes a financial write. */}
 });
 const validate=(chosen=selections)=>void perform('preview',async()=>{if(!intent)return;setStep(3);const result=await engine.preview(intent.raw,transcript,chosen);setPreview(result);});
 function downloadReport(){const url=URL.createObjectURL(new Blob([JSON.stringify(proxy.report(),null,2)],{type:'application/json'})),link=document.createElement('a');link.href=url;link.download='splitvoice-diagnostics.json';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);setNotice(t('studioReportSaved'));}
 const err=failure?diagnose(failure):undefined;
 const credential=(provider:string)=>t(sourceKey[proxy.credentialSources[provider]??(proxy.credentials[provider]?'configured':'missing')]??'studioSourceMissing');
 const verification=(target:string)=>verified[target]?t(verified[target]!.ok?'studioSuccess':'studioFailed'):t('studioNotVerified');
 const intentRaw=intent?.raw as {actions?:{id:string;action:{action:string;params:unknown}}[];requiresClarification?:boolean;clarification?:string}|undefined;
 const memberName=(id:string)=>group?.members.find(m=>m.id===id)?.name??(preview?.data.kind==='plan'?preview.data.steps.flatMap(s=>s.group?.members??[]).find(m=>m.id===id)?.name:undefined)??id;
 return <section className="voice-studio" aria-label={t('studioLabel')}>
  <div className="dev-banner"><div><strong>{t('devConsoleMode')}</strong><p>{t('devConsoleBanner')}</p></div>{onExit&&<button type="button" onClick={onExit}>{t('backToUserConsole')}</button>}</div>
  <header className="studio-hero"><div><p className="studio-identity">{t('studioLabel')}</p><h1>{t('studioTitle')}</h1><p>{t('studioIntro')}</p></div><div className="studio-hero-route" aria-hidden="true"><span>{t('studioStepTranscribe')}</span><span>{t('studioStepClassify')}</span><span>{t('studioStepReview')}</span></div></header>
  <nav className="studio-steps" aria-label={t('studioLabel')}>{stepKeys.map((key,i)=><button type="button" key={key} aria-current={step===i?'step':undefined} disabled={Boolean(busy)||loading||liveActive} onClick={()=>{recorder.current?.cancel();setStep(i);setFailure(undefined);setNotice('');}}><span className="studio-step-number">{new Intl.NumberFormat('en-IN',{minimumIntegerDigits:2}).format(i+1)}</span><span>{t(key)}</span></button>)}</nav>
  <div className="studio-layout"><div className="studio-work" aria-busy={Boolean(busy)||loading}>
   {err&&<section role="alert" className="studio-error"><h3>{err.title}</h3><p>{err.fix}</p><dl><dt>{t('studioStage')}</dt><dd>{err.diagnostic?.stage||t('studioStepConnect')}</dd>{err.diagnostic?.provider&&<><dt>{t('aiProvider')}</dt><dd>{err.diagnostic.provider}</dd></>}{err.diagnostic?.model&&<><dt>{t('aiModel')}</dt><dd>{err.diagnostic.model}</dd></>}{err.status!==undefined&&<><dt>{t('studioHttp')}</dt><dd>{err.status}</dd></>}{err.diagnostic?.upstreamStatus!==undefined&&<><dt>{t('studioUpstream')}</dt><dd>{err.diagnostic.upstreamStatus}</dd></>}{err.diagnostic?.latencyMs!==undefined&&<><dt>{t('studioLatency')}</dt><dd>{t('studioLatencyValue',{latency:err.diagnostic.latencyMs})}</dd></>}{err.diagnostic?.requestId&&<><dt>{t('studioRequestId')}</dt><dd><code>{err.diagnostic.requestId}</code></dd></>}</dl><code>{err.code}</code></section>}
   {notice&&<p className="studio-notice" role="status">{notice}</p>}{busy&&<div className="studio-busy" role="status"><span>{t(busy==='transcribe'?'studioTranscribing':busy==='classify'?'studioClassifying':'studioChecking')}</span>{!['save','disconnect'].includes(busy)&&<button onClick={stopRequest}>{t('studioCancel')}</button>}</div>}
   {step===0&&<section aria-labelledby="connect-title"><h2 id="connect-title">{t('studioConnectTitle')}</h2><p className="studio-lede">{t('studioConnectHelp')}</p>
    <SpeechSettings {...formProps}/><div className="actions"><button disabled={formProps.busy} onClick={()=>save('speech')}>{t('studioSpeechSave')}</button><button disabled={formProps.busy} onClick={()=>test('stt')}>{t('aiTestSpeech')}</button></div><p className="studio-help">{t('studioSpeechTestNote')}</p>
    <IntentSettings {...formProps}/><div className="actions"><button disabled={formProps.busy} onClick={()=>save('intent')}>{t('studioIntentSave')}</button><button disabled={formProps.busy||!config.intent.model.trim()} onClick={()=>test('intent')}>{t('aiTestIntent')}</button></div><p className="studio-help">{t('studioCheckBefore')}</p>
    <details className="studio-details"><summary>{t('aiFallback')}</summary><label className="check"><input type="checkbox" checked={config.fallback!==null} onChange={e=>update('fallback',e.target.checked?{...initialConfig.intent}:null)} disabled={formProps.busy}/>{t('aiEnableFallback')}</label><IntentSettings {...formProps} target="fallback"/>{config.fallback&&<button disabled={formProps.busy||!config.fallback.model} onClick={()=>test('fallback')}>{t('aiTestIntent')}</button>}</details>
    <label className="field studio-self"><span>{t('aiSelfName')}</span><input value={config.selfName} disabled={formProps.busy} onChange={e=>update('selfName',e.target.value)}/></label><LedgerPreferences {...formProps} groups={groups}/>
    <p className="studio-help">{t('aiTestCost')}</p><div className="actions"><button className="primary" disabled={formProps.busy} onClick={()=>save('all')}>{t('aiSave')}</button><button disabled={formProps.busy} onClick={()=>save('all',true)}>{t('aiReset')}</button></div>
    <button className="studio-text-button" disabled={formProps.busy} onClick={()=>void perform('disconnect',async()=>{await proxy.disconnect();setKeys({});setVerified({});setNotice(t('aiDisconnected'));})}>{t('aiDisconnect')}</button>
    <div className="studio-next"><button className="primary" disabled={formProps.busy} onClick={()=>void perform('save',async()=>{if(speechDirty)await saveConfig('speech');setStep(1);})}>{t('studioNextAudio')}</button><button disabled={formProps.busy} onClick={()=>setStep(2)}>{t('studioSkipAudio')}</button></div>
   </section>}
   {step===1&&<section aria-labelledby="transcribe-title"><h2 id="transcribe-title">{t('studioTranscribeTitle')}</h2><p className="studio-lede">{t('studioTranscribeHelp')}</p>
    <LiveVoiceControls key={`${group?.id??''}:${identity}`} transcript={transcript} busy={Boolean(busy)||recording==='recording'||recording==='requesting'} change={editTranscript} onActive={setLiveActive}/>
    <details className="studio-details"><summary>{t('liveClipAlternative')}</summary>
    {!proxy.config.stt.enabled&&<p className="studio-note">{t('studioVoiceDisabled')} <button onClick={()=>setStep(0)}>{t('studioReturnConnect')}</button></p>}
    <div className={`studio-recording ${recording==='recording'?'is-recording':''}`}><svg width="36" height="44" viewBox="0 0 36 44" fill="none" aria-hidden="true"><rect x="12" y="2" width="12" height="24" rx="6" stroke="currentColor" strokeWidth="2"/><path d="M6 20v2a12 12 0 0 0 24 0v-2M18 34v8M11 42h14" stroke="currentColor" strokeWidth="2"/></svg><p role="status">{recording==='recording'?t('voiceRecording',{seconds}):recording==='requesting'?t('voiceRequesting'):t('studioAudioLocal')}</p>
     <div className="actions">{recording==='recording'?<button className="primary" onClick={()=>recorder.current?.stop()}>{t('voiceStop')}</button>:<button className="primary" disabled={Boolean(busy)||liveActive||recording==='requesting'} onClick={()=>{discardAudio();setFailure(undefined);void recorder.current?.start();}}>{t('voiceStart')}</button>}{(recording==='recording'||recording==='requesting')&&<button onClick={()=>recorder.current?.cancel()}>{t('voiceCancel')}</button>}</div>
    </div><label className="field"><span>{t('studioAudioFile')}</span><input ref={file} type="file" accept="audio/*,.m4a,.opus" disabled={Boolean(busy)||liveActive||recording==='recording'||recording==='requesting'} onChange={e=>upload(e.target.files?.[0])}/></label><p className="studio-help">{t('studioAudioHint')}</p>
    <div className="studio-audio-summary">{audio?<><p>{t('studioAudioMeta',{name:audio.name,size:Math.max(1,Math.round(audio.blob.size/1024))})}</p><button disabled={Boolean(busy)} onClick={discardAudio}>{t('studioClearAudio')}</button></>:<p>{t('studioNoAudio')}</p>}</div>
    <button className="primary" disabled={Boolean(busy)||liveActive||!audio||!proxy.config.stt.enabled||recording==='recording'} onClick={transcribe}>{t('studioTranscribe')}</button></details>
    <label className="field studio-transcript" htmlFor="studio-stt-transcript"><span>{t('studioTranscript')}</span></label><textarea id="studio-stt-transcript" value={transcript} maxLength={8000} disabled={Boolean(busy)||liveActive} onChange={e=>editTranscript(e.target.value)}/><p className="studio-help">{t('studioTranscriptHint')}</p>{speechMeta&&<p className="studio-metadata">{t('studioTranscriptMeta',{language:speechMeta.language,latency:speechMeta.latencyMs})}</p>}
    <div className="studio-next"><button className="primary" disabled={Boolean(busy)||liveActive||!transcript.trim()} onClick={()=>setStep(2)}>{t('studioNextIntent')}</button><button disabled={Boolean(busy)||liveActive} onClick={()=>setStep(2)}>{t('studioSkipAudio')}</button></div>
   </section>}
   {step===2&&<section aria-labelledby="classify-title"><h2 id="classify-title">{t('studioClassifyTitle')}</h2><p className="studio-lede">{t('studioClassifyHelp')}</p><p className="studio-context">{group?t('studioGroup',{group:group.name}):t('studioNoContext')}</p>
    <label className="field" htmlFor="studio-intent-transcript"><span>{t('studioTextInput')}</span></label><textarea id="studio-intent-transcript" value={transcript} maxLength={8000} disabled={Boolean(busy)||liveActive} onChange={e=>editTranscript(e.target.value)}/>
    {intentDirty&&<p className="studio-note">{t('studioUnsaved')} <button disabled={Boolean(busy)} onClick={()=>save('intent')}>{t('studioIntentSave')}</button></p>}<p className="studio-metadata">{t('studioSavedProvider',{provider:proxy.config.intent.provider,model:proxy.config.intent.model||t('aiNoModel')})}</p>
    {!proxy.config.intent.model&&<p className="studio-note">{t('studioNoModel')} <button onClick={()=>setStep(0)}>{t('studioReturnConnect')}</button></p>}
    <button className="primary" disabled={Boolean(busy)||!transcript.trim()||!proxy.config.intent.model||intentDirty} onClick={classify}>{t('studioClassify')}</button>
    {intent?<section className="studio-intent-result" data-testid="studio-intent"><p className="studio-validation">{t('studioSchemaValid')}</p><p className="studio-metadata">{t('studioIntentMeta',{provider:intent.provider,model:intent.model,latency:intent.latencyMs})}</p>{intent.usage?.inputTokens!==undefined&&<p className="studio-metadata">{t('aiTokens',{input:intent.usage.inputTokens,output:intent.usage.outputTokens??t('aiUnavailable')})}</p>}{intent.usage?.cost!==undefined&&<p className="studio-metadata">{t('aiCost',{amount:intent.usage.cost.toString(),currency:intent.usage.currency??''})}</p>}{intentRaw?.requiresClarification?<><h3>{t('studioClarification')}</h3><p>{intentRaw.clarification}</p></>:<ol>{intentRaw?.actions?.map(a=><li key={a.id}><code>{a.action.action}</code></li>)}</ol>}
    <details className="studio-details"><summary>{t('studioStructured')}</summary><pre>{JSON.stringify(intent.raw,null,2)}</pre></details><button disabled={Boolean(busy)} onClick={()=>validate()}>{t('studioNextReview')}</button></section>:<p className="studio-empty">{t('studioNoClassification')}</p>}
   </section>}
   {step===3&&<section aria-labelledby="review-title"><h2 id="review-title">{t('studioReviewTitle')}</h2><p className="studio-lede">{t('studioReviewHelp')}</p><p className="studio-validation">{t('studioDryRun')}</p>
    {!intent?<p className="studio-empty">{t('studioNoPreview')}</p>:!preview?<button className="primary" disabled={Boolean(busy)} onClick={()=>validate()}>{t('studioNextReview')}</button>:<div className="action-result studio-preview" data-testid="studio-preview"><p>{preview.response}</p><ResultData data={preview.data} {...(group?{group}:{})}/>
     {preview.status==='preview'&&<><h3>{t('balanceChanges')}</h3>{Object.entries(preview.balanceChanges).map(([id,value])=><div className="balance-row" key={id}><span>{memberName(id)}</span><span className="money">{amount(value,true)}</span></div>)}</>}
     {preview.choices?.map(option=><button key={`${option.key}:${option.id}`} className="full" disabled={Boolean(busy)} onClick={()=>{const selected={...selections,[option.key]:option.id};setSelections(selected);validate(selected);}}>{option.label}</button>)}
     {['preview','completed'].includes(preview.status)&&<div className="studio-next"><button className="primary" disabled={Boolean(busy)} onClick={()=>onReview({id:crypto.randomUUID(),input:transcript,raw:intent.raw,selections})}>{t('studioHandoff')}</button><p className="studio-help">{t('studioHandoffHint')}</p></div>}
    </div>}
   </section>}
  </div><aside className="studio-sidebar" aria-label={t('studioConnection')}><h2>{t('studioConnection')}</h2><dl className="studio-checklist"><dt>{t('studioLocal')}</dt><dd><span className="studio-status" data-connected={connected}>{t(connected?'studioConnected':'studioNotConnected')}</span></dd><dt>{t('aiSpeech')}</dt><dd><strong>{credential('sarvam')}</strong><small>{t('studioTestStatus',{provider:'Sarvam',status:verification('stt')})}</small></dd><dt>{t('aiIntent')}</dt><dd><strong>{proxy.config.intent.provider}</strong><small>{proxy.config.intent.model||t('aiNoModel')}</small><small>{credential(proxy.config.intent.provider)}</small><small>{verification('intent')}</small></dd></dl>
   <button className="full" disabled={Boolean(busy)||loading} onClick={()=>void perform('health',async signal=>{try{await proxy.health(signal);await proxy.session(signal);setConnected(true);setNotice(t('studioHealthy'));}catch(e){setConnected(false);throw e;}})}>{t('studioCheckLocal')}</button><p className="studio-help">{t('studioSessionNote')}</p>
   <details className="studio-details" open><summary>{t('studioRequestActivity')}</summary>{!proxy.trace.length?<p>{t('studioNoActivity')}</p>:<ol className="studio-trace">{[...proxy.trace].reverse().slice(0,8).map((entry,i)=><li key={`${entry.id}:${i}`}><div><code>{entry.route}</code><span>{t(entry.status==='success'?'studioSuccess':'studioFailed')}</span></div><small>{t('studioLatencyValue',{latency:entry.latencyMs})}{entry.httpStatus!==undefined&&<span> · {entry.httpStatus}</span>}</small>{entry.code&&<code className="studio-trace-code">{entry.code}</code>}</li>)}</ol>}</details>
   <button className="full" onClick={downloadReport}>{t('studioReport')}</button><p className="studio-help">{t('studioReportNote')}</p>
  </aside></div>
 </section>;
}
