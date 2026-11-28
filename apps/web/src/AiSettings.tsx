import { useEffect,useState } from 'react';
import { settings,readSnapshot } from './data.js';
import { initialConfig,proxy,providers,ApiError,type AiConfig } from './ai-client.js';
import { t } from './locale.js';
import type { Group } from '@splitvoice/shared';
export async function loadAiSettings(){
 const saved=await settings.get('aiConfig');if(saved){try{proxy.config=cleanConfig(JSON.parse(saved.value));}catch{proxy.config=structuredClone(initialConfig);}}
 try{const info=await proxy.session();if(saved)await proxy.configure(proxy.config);else proxy.config=info.config;}catch{/* Manual use and local rules do not depend on the proxy. */}
}
export function cleanConfig(value:AiConfig):AiConfig {
 const c=structuredClone(value);
 for(const p of [c.intent,c.fallback])if(p?.baseUrl){const u=new URL(p.baseUrl);if(u.username||u.password||u.search||u.hash)throw new ApiError('untrusted-endpoint');}
 const pick=(p:AiConfig['intent'])=>({provider:p.provider,model:p.model,format:p.format,timeoutMs:p.timeoutMs,...(p.baseUrl?{baseUrl:p.baseUrl}:{})});
 return {intent:pick(c.intent),fallback:c.fallback?pick(c.fallback):null,stt:{enabled:c.stt.enabled,model:c.stt.model,language:c.stt.language,autoDetect:c.stt.autoDetect,mode:c.stt.mode},previewFirst:c.previewFirst,instantLimit:c.instantLimit,selfName:c.selfName,groupAliases:c.groupAliases};
}
export function AiSettings(){
 const [config,setConfig]=useState<AiConfig>(()=>structuredClone(proxy.config)),[keys,setKeys]=useState<Record<string,string>>({}),[message,setMessage]=useState(''),[busy,setBusy]=useState(false),[groups,setGroups]=useState<Group[]>([]);
 useEffect(()=>{void loadAiSettings().then(()=>setConfig(structuredClone(proxy.config)));void readSnapshot().then(s=>setGroups(Object.values(s.state.groups)));return()=>setKeys({});},[]);
 const update=<K extends keyof AiConfig>(key:K,value:AiConfig[K])=>setConfig(c=>({...c,[key]:value}));
 const save=async(reset=false)=>{
  setBusy(true);setMessage('');try{const safe=cleanConfig(reset?initialConfig:config);await proxy.configure(safe,reset?{}:keys,reset);await settings.put({key:'aiConfig',value:JSON.stringify(safe)});setKeys({});setConfig(safe);setMessage(t('aiSaved'));}catch(e){setMessage(t('aiError',{code:e instanceof ApiError?e.code:'invalid-config'}));}finally{setBusy(false);}
 };
 const test=async(target:'stt'|'intent'|'fallback')=>{setBusy(true);setMessage('');try{await proxy.configure(cleanConfig(config),keys);setKeys({});const r=await proxy.call('/test',{target}) as {ok:boolean;latencyMs:number};setMessage(r.ok?t('aiConnected',{latency:r.latencyMs}):t('aiFailed'));}catch(e){setMessage(t('aiError',{code:e instanceof ApiError?e.code:'request-failed'}));}finally{setBusy(false);}};
 const providerFields=(target:'intent'|'fallback')=>{
  const p=config[target];if(!p)return null;
  const set=(patch:Partial<typeof p>)=>update(target,{...p,...patch});
  return <fieldset><legend>{t(target==='intent'?'aiIntent':'aiFallback')}</legend>
   <label className="field"><span>{t('aiProvider')}</span><select value={p.provider} onChange={e=>set({provider:e.target.value as typeof p.provider,baseUrl:'',format:'json'})}>{providers.map(id=><option key={id} value={id}>{id}</option>)}</select></label>
   <label className="field"><span>{t('aiModel')}</span><input list={`models-${target}`} value={p.model} onChange={e=>set({model:e.target.value})} placeholder={t('aiModelHint')} /><datalist id={`models-${target}`}>{[p.model, ...(p.provider==='sarvam'?['sarvam-105b','sarvam-105b-conversations']:p.provider==='groq'?['openai/gpt-oss-20b','openai/gpt-oss-120b']:p.provider==='ollama'?['gpt-oss']:[])].filter(Boolean).map((id,i)=><option key={`${id}-${i}`} value={id} />)}</datalist></label>
   <label className="field"><span>{t('aiFormat')}</span><select value={p.format} onChange={e=>set({format:e.target.value as typeof p.format})}><option value="json">{t('aiJson')}</option><option value="schema">{t('aiSchema')}</option>{p.provider!=='ollama'&&<option value="tool">{t('aiTools')}</option>}</select></label>
   {['custom','ollama'].includes(p.provider)&&<label className="field"><span>{t('aiEndpoint')}</span><input value={p.baseUrl??''} onChange={e=>set({baseUrl:e.target.value})} /></label>}
   <label className="field"><span>{t('aiTimeout')}</span><input type="number" min="1000" max="120000" value={p.timeoutMs} onChange={e=>set({timeoutMs:Number(e.target.value)})} /></label>
   <label className="field"><span>{t('aiKey',{provider:p.provider})}</span><input type="password" autoComplete="new-password" value={keys[p.provider]??''} onChange={e=>setKeys(k=>({...k,[p.provider]:e.target.value}))} /></label>
   <p className="muted">{t(proxy.credentials[p.provider]?'aiKeyPresent':'aiKeyMissing')}</p><button disabled={busy||!p.model} onClick={()=>void test(target)}>{t('aiTestIntent')}</button>
  </fieldset>;
 };
 return <section className="ai-settings"><h1>{t('settings')}</h1><p>{t('aiPrivacy')}</p>{message&&<p role="status" className="message">{message}</p>}
  <fieldset><legend>{t('aiSpeech')}</legend><label className="check"><input type="checkbox" checked={config.stt.enabled} onChange={e=>update('stt',{...config.stt,enabled:e.target.checked})} />{t('aiEnableVoice')}</label>
   <p>{t('aiSarvam')}</p><label className="field"><span>{t('aiSpeechModel')}</span><select value={config.stt.model} onChange={e=>update('stt',{...config.stt,model:e.target.value as typeof config.stt.model})}><option value="saaras:v4">saaras:v4</option><option value="saaras:v3">saaras:v3</option></select></label>
   <label className="check"><input type="checkbox" checked={config.stt.autoDetect} onChange={e=>update('stt',{...config.stt,autoDetect:e.target.checked})} />{t('aiAutoLanguage')}</label>
   <label className="field"><span>{t('aiLanguage')}</span><select value={config.stt.language} onChange={e=>update('stt',{...config.stt,language:e.target.value})}>{['en','ta','hi','bn','kn','ml','mr','od','pa','te','gu','as','ur','ne','kok','ks','sd','sa','sat','mni','brx','mai','doi'].map(code=><option key={code} value={`${code}-IN`}>{code}-IN</option>)}</select></label>
   <label className="field"><span>{t('aiMode')}</span><select value={config.stt.mode} onChange={e=>update('stt',{...config.stt,mode:e.target.value as typeof config.stt.mode})}><option value="codemix">codemix</option><option value="transcribe">transcribe</option><option value="translit">translit</option></select></label>
   <label className="field"><span>{t('aiSarvamKey')}</span><input type="password" autoComplete="new-password" value={keys.sarvam??''} onChange={e=>setKeys(k=>({...k,sarvam:e.target.value}))} /></label>
   <p className="muted">{t(proxy.credentials.sarvam?'aiKeyPresent':'aiKeyMissing')}</p><button disabled={busy} onClick={()=>void test('stt')}>{t('aiTestSpeech')}</button>
  </fieldset>
  {providerFields('intent')}<label className="check"><input type="checkbox" checked={config.fallback!==null} onChange={e=>update('fallback',e.target.checked?{...initialConfig.intent}:null)} />{t('aiEnableFallback')}</label>{providerFields('fallback')}
  <fieldset><legend>{t('aiPolicy')}</legend><label className="field"><span>{t('aiSelfName')}</span><input value={config.selfName} onChange={e=>update('selfName',e.target.value)} /></label>
   <label className="check"><input type="checkbox" checked={config.previewFirst} onChange={e=>update('previewFirst',e.target.checked)} />{t('aiPreviewFirst')}</label>
   {!config.previewFirst&&<label className="field"><span>{t('aiInstantLimit')}</span><input inputMode="decimal" value={config.instantLimit} onChange={e=>update('instantLimit',e.target.value)} /></label>}
   {groups.map(g=><label className="field" key={g.id}><span>{t('aiAliases',{group:g.name})}</span><input value={(config.groupAliases[g.id]??[]).join(', ')} onChange={e=>update('groupAliases',{...config.groupAliases,[g.id]:e.target.value.split(',').map(v=>v.trim()).filter(Boolean)})} /></label>)}
  </fieldset><p className="muted">{t('aiTestCost')}</p><div className="actions"><button className="primary" disabled={busy} onClick={()=>void save()}>{t('aiSave')}</button><button disabled={busy} onClick={()=>void save(true)}>{t('aiReset')}</button><button disabled={busy} onClick={()=>void proxy.disconnect().then(()=>{setKeys({});setMessage(t('aiDisconnected'));})}>{t('aiDisconnect')}</button></div>
  <section><h2>{t('aiDiagnostics')}</h2><p>{t('aiSelected',{provider:config.intent.provider,model:config.intent.model||t('aiNoModel')})}</p>{proxy.last&&('error'in proxy.last?<p>{t('aiError',{code:proxy.last.error})}</p>:<><p>{t('aiLastRequest',{provider:proxy.last.provider,model:proxy.last.model})}</p><p>{t('aiConnected',{latency:proxy.last.latencyMs})}</p>{proxy.last.usage?.inputTokens!==undefined&&<p>{t('aiTokens',{input:proxy.last.usage.inputTokens,output:proxy.last.usage.outputTokens??t('aiUnavailable')})}</p>}{proxy.last.usage?.cost!==undefined&&<p>{t('aiCost',{amount:proxy.last.usage.cost.toString(),currency:proxy.last.usage.currency??''})}</p>}</>)}</section>
 </section>;
}
