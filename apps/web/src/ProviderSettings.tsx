import type {Group} from '@splitvoice/shared';
import {proxy,providers,type AiConfig} from './ai-client.js';
import {t} from './locale.js';
export type SettingsProps={config:AiConfig;update:<K extends keyof AiConfig>(key:K,value:AiConfig[K])=>void;keys:Record<string,string>;keyChange:(provider:string,value:string)=>void;busy:boolean};
export function SpeechSettings({config,update,keys,keyChange,busy}:SettingsProps){
 return <fieldset disabled={busy} className="studio-provider"><legend>{t('aiSpeech')}</legend>
  <p className="muted">{t('aiSarvam')}</p>
  <label className="field"><span>{t('aiSarvamKey')}</span><input type="password" autoComplete="new-password" value={keys.sarvam??''} onChange={e=>keyChange('sarvam',e.target.value)} placeholder={t(proxy.credentials.sarvam?'studioKeyKeep':'studioKeyPlaceholder')} /></label>
  <p className="credential-note">{t(proxy.credentials.sarvam?'aiKeyPresent':'aiKeyMissing')}</p>
  <div className="studio-fields"><label className="field"><span>{t('aiSpeechModel')}</span><select value={config.stt.model} onChange={e=>update('stt',{...config.stt,model:e.target.value as typeof config.stt.model})}><option value="saaras:v4">saaras:v4</option><option value="saaras:v3">saaras:v3</option></select></label>
  <label className="check"><input type="checkbox" checked={config.stt.enabled} onChange={e=>update('stt',{...config.stt,enabled:e.target.checked})}/>{t('aiEnableVoice')}</label></div>
  <details className="studio-details"><summary>{t('studioAdvanced')}</summary>
   <label className="check"><input type="checkbox" checked={config.stt.autoDetect} onChange={e=>update('stt',{...config.stt,autoDetect:e.target.checked})}/>{t('aiAutoLanguage')}</label>
   <label className="field"><span>{t('aiLanguage')}</span><select value={config.stt.language} onChange={e=>update('stt',{...config.stt,language:e.target.value})}>{['en','ta','hi','bn','kn','ml','mr','od','pa','te','gu','as','ur','ne','kok','ks','sd','sa','sat','mni','brx','mai','doi'].map(code=><option key={code} value={`${code}-IN`}>{code}-IN</option>)}</select></label>
   <label className="field"><span>{t('aiMode')}</span><select value={config.stt.mode} onChange={e=>update('stt',{...config.stt,mode:e.target.value as typeof config.stt.mode})}>{['codemix','transcribe','translit'].map(mode=><option key={mode} value={mode}>{mode}</option>)}</select></label>
  </details>
 </fieldset>;
}
export function IntentSettings({config,update,keys,keyChange,busy,target='intent'}:SettingsProps & {target?:'intent'|'fallback'}){
 const p=config[target];if(!p)return null;const set=(patch:Partial<typeof p>)=>update(target,{...p,...patch});
 return <fieldset disabled={busy} className="studio-provider"><legend>{t(target==='intent'?'aiIntent':'aiFallback')}</legend>
  <div className="studio-fields"><label className="field"><span>{t('aiProvider')}</span><select value={p.provider} onChange={e=>set({provider:e.target.value as typeof p.provider,baseUrl:'',format:'json',model:''})}>{providers.map(id=><option key={id} value={id}>{id}</option>)}</select></label>
   <label className="field"><span>{t('aiModel')}</span><input value={p.model} onChange={e=>set({model:e.target.value})} placeholder={t('aiModelHint')} spellCheck={false}/></label></div>
  <label className="field"><span>{t('aiKey',{provider:p.provider})}</span><input type="password" autoComplete="new-password" value={keys[p.provider]??''} placeholder={t(proxy.credentials[p.provider]?'studioKeyKeep':'studioKeyPlaceholder')} onChange={e=>keyChange(p.provider,e.target.value)}/></label>
  <p className="credential-note">{t(proxy.credentials[p.provider]?'aiKeyPresent':'aiKeyMissing')}</p>
  <details className="studio-details"><summary>{t('studioAdvanced')}</summary>
   <label className="field"><span>{t('aiFormat')}</span><select value={p.format} onChange={e=>set({format:e.target.value as typeof p.format})}><option value="json">{t('aiJson')}</option><option value="schema">{t('aiSchema')}</option>{p.provider!=='ollama'&&<option value="tool">{t('aiTools')}</option>}</select></label>
   {['custom','ollama'].includes(p.provider)&&<label className="field"><span>{t('aiEndpoint')}</span><input value={p.baseUrl??''} onChange={e=>set({baseUrl:e.target.value})}/></label>}
   <label className="field"><span>{t('aiTimeout')}</span><input type="number" min="1000" max="120000" value={p.timeoutMs} onChange={e=>set({timeoutMs:Number(e.target.value)})}/></label>
  </details>
 </fieldset>;
}
export function LedgerPreferences({config,update,busy,groups}:SettingsProps & {groups:Group[]}){
 return <details className="studio-details"><summary>{t('studioPreferences')}</summary><fieldset disabled={busy}>
  <label className="check"><input type="checkbox" checked={config.previewFirst} onChange={e=>update('previewFirst',e.target.checked)}/>{t('aiPreviewFirst')}</label>
  {!config.previewFirst&&<label className="field"><span>{t('aiInstantLimit')}</span><input inputMode="decimal" value={config.instantLimit} onChange={e=>update('instantLimit',e.target.value)}/></label>}
  {groups.map(g=><label className="field" key={g.id}><span>{t('aiAliases',{group:g.name})}</span><input value={(config.groupAliases[g.id]??[]).join(', ')} onChange={e=>update('groupAliases',{...config.groupAliases,[g.id]:e.target.value.split(',').map(v=>v.trim()).filter(Boolean)})}/></label>)}
 </fieldset></details>;
}
