import { useEffect, useRef, useState, type ReactNode } from 'react';
import QRCode from 'qrcode';
import { ActionSession, MockParser, RuleBasedParser, actionRegistry, catalog, type Data, type ExecutionResult, type Expense, type Group } from '@splitvoice/shared';
import { actions, actionRuntime, store } from './data.js';
import { amount,date } from './format.js';
import { VoiceControls } from './VoiceControls.js';
import { submitVoice,voice,localControl } from './voice-actions.js';
import { loadAiSettings } from './ai-settings.js';
import {diagnose} from './ai-errors.js';
import type {DiagnosticReview} from './VoiceStudio.js';
import { ApiError,proxy } from './ai-client.js';
import { t } from './locale.js';

function NumberValue({ value }: { value: number }) { return <span className="money">{amount(value, true)}</span>; }
export function ExpenseDetails({ expense, group }: { expense: Expense; group?: Group }) {
  const name = (id: string) => group?.members.find(m => m.id === id)?.name ?? id;
  return <div className="action-expense"><h3>{expense.title}</h3>{expense.date&&<p>{t('expenseDate',{date:date(expense.date)})}</p>}<p className="money">{amount(expense.total)}</p>
    <p className="muted">{t('expenseCharges',{tax:amount(expense.tax),service:amount(expense.service),tip:amount(expense.tip)})}</p><h4>{t('payers')}</h4>{expense.payers.map(p => <div className="balance-row" key={p.member}><span>{name(p.member)}</span><NumberValue value={p.amount} /></div>)}
    <h4>{t('sharesLabel')}</h4>{Object.entries(expense.shares).map(([id, value]) => <div className="balance-row" key={id}><span>{name(id)}</span><NumberValue value={value} /></div>)}</div>;
}
function PaymentQR({ uri }: { uri: string }) {
  const [src, setSrc] = useState('');
  useEffect(() => { let current = true; void QRCode.toDataURL(uri, { width: 240, margin: 4 }).then(s => { if (current) setSrc(s); }); return () => { current = false; }; }, [uri]);
  return src ? <img src={src} width="240" height="240" alt={t('qr')} /> : null;
}
export function ResultData({ data, group }: { data: Data; group?: Group }): ReactNode {
  const name = (id: string) => group?.members.find(m => m.id === id)?.name ?? id;
  switch (data.kind) {
    case 'plan': return <>{data.steps.map((step,index) => <section key={`${step.id}:${index}`} className="plan-step"><h3>{step.title}</h3>{step.group && <p>{step.group.name}</p>}{step.before && <><h4>{t('before')}</h4><ExpenseDetails expense={step.before} {...(step.group?{group:step.group}:{})} /><h4>{t('after')}</h4></>}<ResultData data={step.data} {...(step.group?{group:step.group}:{})} /></section>)}</>;
    case 'expenses': return <>{data.expenses.length === 0 && <p>{t('noResults')}</p>}{data.expenses.map(r => <div key={r.expense.id}>
      {r.reversed && <p>{t('reversedRecord')}</p>}<ExpenseDetails expense={r.expense} {...(group ? { group } : {})} /></div>)}</>;
    case 'balances': return <>{Object.entries(data.balances).map(([id, value]) => <div className="balance-row" key={id}><span>{name(id)}</span><NumberValue value={value} /></div>)}</>;
    case 'members': return <ul>{data.members.map(m => <li key={m.id}>{m.name}</li>)}</ul>;
    case 'groups': return <ul>{data.groups.map(g => <li key={g.id}>{g.name}</li>)}</ul>;
    case 'settlements': return <>{data.heuristic&&<p>{t('heuristic')}</p>}{!data.payments.length && <p>{t('noResults')}</p>}{data.payments.map((p, i) => <div className="ruled-row" key={p.id ?? i}><span>{t('transfer', { from: name(p.from), to: name(p.to) })}<small>{t(p.reversed ? 'reversedRecord' : 'activeRecord')}</small></span><NumberValue value={p.amount} /></div>)}</>;
    case 'explanation': return <><NumberValue value={data.balance} />{data.entries.map((e, i) => <div className="ruled-row" key={i}><span>{e.title}</span><NumberValue value={e.amount} /></div>)}</>;
    case 'spending': return <p>{t('spendingTotals', { group: amount(data.groupTotal), share: amount(data.myShare), personal: amount(data.personal) })}</p>;
    case 'payment': return <><p>{t('exactAmount', { amount: amount(data.amount) })}</p><p>{data.payee}</p><a className="button" href={data.uri}>{t('upi')}</a><PaymentQR uri={data.uri} /></>;
    case 'personal': return <p>{t('paidDetail', { name: data.title, amount: amount(data.amount) })}</p>;
    default: return null;
  }
}
const devEnabled = () => new URLSearchParams(location.search).get('dev') === '1';
export function CommandPanel({ group, identity, review, hidden = false, refresh }: { group?: Group; identity:string; review?:DiagnosticReview; hidden?: boolean; refresh: () => Promise<unknown> }) {
  const [, render] = useState(0), [input, setInput] = useState(''), [busy, setBusy] = useState(false);
  const [normalized,setNormalized]=useState('');
  const [liveActive,setLiveActive]=useState(false);
  const [override,setOverride]=useState<ExecutionResult|import('@splitvoice/shared').VoiceResult>();
  const generation=useRef(0);const [processingAi,setProcessingAi]=useState(false);
  const lastReview=useRef<string|undefined>(undefined);
  const abort=useRef<AbortController|undefined>(undefined);
  const [voiceHistory,setVoiceHistory]=useState<{input:string;result:ExecutionResult}[]>([]);
  useEffect(()=>{void loadAiSettings();return()=>abort.current?.abort();},[]);
  useEffect(()=>{abort.current?.abort();generation.current++;setBusy(false);setProcessingAi(false);voice.sync(group?.id,identity);setOverride(undefined);setVoiceHistory([]);setNormalized('');},[group?.id,identity]);
  const [showHelp, setShowHelp] = useState(false);
  useEffect(() => actions.subscribe(() => render(n => n + 1)), []);
  const latest = override??actions.history.at(-1)?.result;
  const pending = voice.pending?.result??actions.pendingResult;
  const display = pending && !['clarification','unsupported','invalid'].includes(latest?.status ?? '') ? { ...pending, response: latest?.status === 'preview' ? latest.response : pending.response } : latest;
  async function run(work: () => Promise<ExecutionResult> | ExecutionResult) {
    const current=++generation.current;setBusy(true);
    try { const result=await work();if(current!==generation.current)return;setOverride(result);setVoiceHistory(h=>[...h,{input,result}].slice(-30));await refresh(); }
    catch(error) { if(current!==generation.current)return;if(error instanceof ApiError&&error.code==='cancelled'||error instanceof DOMException&&error.name==='AbortError')return;voice.invalidatePreview();setOverride(actions.report({ code:'execution-failed',message:error instanceof ApiError?t('diagInlineError',{title:diagnose(error).title,fix:diagnose(error).fix}):t('error.generic') })); }
    finally { if(current===generation.current){setBusy(false);setProcessingAi(false);} }
  }
  useEffect(()=>{if(review&&lastReview.current!==review.id){lastReview.current=review.id;setInput(review.input);actions.cancel();void run(()=>voice.preview(review.raw,review.input,review.selections));}},[review]);
  if (hidden) return null;
  return <section className="command-panel" aria-label={t('commandTitle')}>
    <h2>{t('commandTitle')}</h2>{group&&<p>{t('commandGroupContext',{group:group.name})}</p>}<p className="muted">{t('commandHint')}</p>
    <VoiceControls key={`${group?.id??'global'}:${identity}`} transcript={input} busy={busy} change={setInput} onActive={setLiveActive} onFinal={text=>{setNormalized(text);abort.current=new AbortController();setProcessingAi(true);void run(()=>submitVoice(text,abort.current!.signal,setNormalized));}} />
    {normalized&&<section className="normalized-instruction"><h3>{t('normalizedInstruction')}</h3><p>{normalized}</p></section>}
    <form onSubmit={e => { e.preventDefault(); if(busy||liveActive)return;setProcessingAi(Boolean(proxy.config.intent.model&&!localControl(input)));abort.current=new AbortController();if(localControl(input)==='help')setShowHelp(true);void run(() => submitVoice(input,abort.current!.signal,setNormalized)); }}>
      <label className="field" htmlFor="khata-command"><span>{t('commandInput')}</span></label><textarea id="khata-command" data-testid="command-input" disabled={busy||liveActive} required maxLength={1000} value={input} onChange={e => setInput(e.target.value)} />
      <div className="actions"><button className="primary" disabled={busy||liveActive}>{busy ? t('commandWorking') : t('commandSubmit')}</button>{busy&&processingAi&&<button type="button" onClick={()=>{generation.current++;abort.current?.abort();setOverride(voice.cancel());setBusy(false);setProcessingAi(false);}}>{t('aiCancelRequest')}</button>}<button type="button" onClick={() => setShowHelp(!showHelp)}>{t('actionHelp')}</button></div>
    </form>
    <button className="command-example" onClick={() => setInput(t(group ? 'commandGroupExample' : 'commandGlobalExample'))}>{t('commandExample', { example: t(group ? 'commandGroupExample' : 'commandGlobalExample') })}</button>
    {display && <section className="action-result" data-testid="command-result" aria-live="polite">
      <p>{display.response}</p>
      {display.preview?.before && <><h3>{t('before')}</h3><ExpenseDetails expense={display.preview.before} {...(group ? { group } : {})} /><h3>{t('after')}</h3></>}
      <ResultData data={display.data} {...(group ? { group } : {})} />
      {display.status === 'preview' && <><h3>{t('balanceChanges')}</h3>{Object.entries(display.balanceChanges).map(([id, value]) => <div className="balance-row" key={id}><span>{group?.members.find(m => m.id === id)?.name ?? (display.data.kind==='plan'?display.data.steps.flatMap(s=>s.group?.members??[]).find(m=>m.id===id)?.name:undefined) ?? id}</span><NumberValue value={value} /></div>)}
        <div className="actions"><button className="primary" disabled={busy||liveActive} onClick={() => void run(() => voice.pending?.token===display.preview!.token?voice.confirm(display.preview!.token):actions.confirm(display.preview!.token))}>{t('confirmAction')}</button><button disabled={busy||liveActive} onClick={() => { voice.cancel();actions.cancel();setOverride(undefined);document.querySelector<HTMLTextAreaElement>('.command-panel textarea')?.focus(); }}>{t('editCommand')}</button><button disabled={busy||liveActive} onClick={() =>{voice.cancel();setOverride(actions.cancel());}}>{t('cancelAction')}</button></div></>}
      {'choices' in display && (display.choices as import('@splitvoice/shared').VoiceChoice[]|undefined)?.map(option=><button className="full" key={`${option.key}:${option.id}`} disabled={busy||liveActive} onClick={()=>void run(()=>voice.choose(option.key,option.id))}>{option.label}</button>)}
      {display.issues.flatMap(issue => issue.options ?? []).map(option => <button className="full" key={option.id} disabled={busy||liveActive} onClick={() => void run(() => actions.prepare(option.action))}>{option.label}</button>)}
      {display.status === 'completed' && display.undo && <button disabled={busy||liveActive} onClick={() => void run(() => actions.prepare(display.undo))}>{t('undoAction')}</button>}
    </section>}
    {showHelp && <section className="action-help"><h3>{t('actionHelp')}</h3>{catalog().filter(e=>e.implementationStatus==='implemented').map(entry => <div className="ruled-row" key={entry.id}><div><strong>{entry.title}</strong><p>{entry.description}</p>{entry.implementationStatus === 'implemented' ? entry.parserSupport === 'english-subset' ? <button onClick={() => setInput(entry.examples[0]!)}>{entry.examples[0]}</button> : <p>{t('structuredOnly')}</p> : <p>{t('pending', { reason: entry.dependency ?? entry.description })}</p>}</div></div>)}</section>}
    <details><summary>{t('commandHistory')}</summary>{!actions.history.length && <p>{t('commandEmpty')}</p>}<ol className="command-history">{voiceHistory.map((entry,i)=><li key={`voice-${i}`}><strong>{entry.input}</strong><p>{entry.result.response}</p></li>)}{actions.history.map(entry => <li key={entry.id}><strong>{entry.input || actionRegistry[entry.result.actionId].title}</strong><p>{entry.result.response}</p></li>)}</ol></details>
    {devEnabled() && <Diagnostics refresh={refresh} />}
  </section>;
}
function Diagnostics({ refresh }: { refresh: () => Promise<unknown> }) {
  const [session] = useState(() => new ActionSession(store, actionRuntime));
  const [adapter, setAdapter] = useState('rule'), [raw, setRaw] = useState(''), [trace, setTrace] = useState<unknown>();
  return <details className="diagnostics"><summary>{t('diagnostics')}</summary>
    <label className="field" htmlFor="parser-adapter"><span>{t('parser')}</span></label><select id="parser-adapter" value={adapter} onChange={e => setAdapter(e.target.value)}><option value="rule">{t('ruleParser')}</option><option value="mock">{t('mockParser')}</option><option value="structured">{t('rawInput')}</option></select>
    <label className="field" htmlFor="dev-action-json"><span>{t('rawInput')}</span></label><textarea id="dev-action-json" value={raw} onChange={e => setRaw(e.target.value)} />
    <button onClick={() => void (async () => {
      const ctx = await actions.context(); session.setScope(ctx);
      try { if (adapter === 'structured') await session.prepare(JSON.parse(raw), { dryRun: true }); else await session.submit(raw, adapter === 'mock' ? new MockParser() : new RuleBasedParser(), true); }
      catch { session.report({ code: 'unsupported', message: t('error.invalid-command') }); }
      setTrace(structuredClone(session.trace)); await refresh();
    })()}>{t('inspect')}</button>
    <pre>{JSON.stringify(trace, null, 2)}</pre><details><summary>{t('catalog')}</summary><pre>{JSON.stringify(catalog(), null, 2)}</pre></details>
  </details>;
}
