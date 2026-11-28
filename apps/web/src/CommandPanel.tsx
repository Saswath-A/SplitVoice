import { useEffect, useState, type ReactNode } from 'react';
import QRCode from 'qrcode';
import { ActionSession, MockParser, RuleBasedParser, actionRegistry, catalog, type Data, type ExecutionResult, type Expense, type Group } from '@splitvoice/shared';
import { actions, actionRuntime, store } from './data.js';
import { amount } from './format.js';
import { t } from './locale.js';

function NumberValue({ value }: { value: number }) { return <span className="money">{amount(value, true)}</span>; }
function ExpenseDetails({ expense, group }: { expense: Expense; group?: Group }) {
  const name = (id: string) => group?.members.find(m => m.id === id)?.name ?? id;
  return <div className="action-expense"><h3>{expense.title}</h3><p className="money">{amount(expense.total)}</p>
    <h4>{t('payers')}</h4>{expense.payers.map(p => <div className="balance-row" key={p.member}><span>{name(p.member)}</span><NumberValue value={p.amount} /></div>)}
    <h4>{t('sharesLabel')}</h4>{Object.entries(expense.shares).map(([id, value]) => <div className="balance-row" key={id}><span>{name(id)}</span><NumberValue value={value} /></div>)}</div>;
}
function PaymentQR({ uri }: { uri: string }) {
  const [src, setSrc] = useState('');
  useEffect(() => { let current = true; void QRCode.toDataURL(uri, { width: 240, margin: 4 }).then(s => { if (current) setSrc(s); }); return () => { current = false; }; }, [uri]);
  return src ? <img src={src} width="240" height="240" alt={t('qr')} /> : null;
}
function ResultData({ data, group }: { data: Data; group?: Group }): ReactNode {
  const name = (id: string) => group?.members.find(m => m.id === id)?.name ?? id;
  switch (data.kind) {
    case 'expenses': return <>{data.expenses.length === 0 && <p>{t('noResults')}</p>}{data.expenses.map(r => <div key={r.expense.id}>
      {r.reversed && <p>{t('reversedRecord')}</p>}<ExpenseDetails expense={r.expense} {...(group ? { group } : {})} /></div>)}</>;
    case 'balances': return <>{Object.entries(data.balances).map(([id, value]) => <div className="balance-row" key={id}><span>{name(id)}</span><NumberValue value={value} /></div>)}</>;
    case 'members': return <ul>{data.members.map(m => <li key={m.id}>{m.name}</li>)}</ul>;
    case 'groups': return <ul>{data.groups.map(g => <li key={g.id}>{g.name}</li>)}</ul>;
    case 'settlements': return <>{!data.payments.length && <p>{t('noResults')}</p>}{data.payments.map((p, i) => <div className="ruled-row" key={p.id ?? i}><span>{t('transfer', { from: name(p.from), to: name(p.to) })}<small>{t(p.reversed ? 'reversedRecord' : 'activeRecord')}</small></span><NumberValue value={p.amount} /></div>)}</>;
    case 'explanation': return <><NumberValue value={data.balance} />{data.entries.map((e, i) => <div className="ruled-row" key={i}><span>{e.title}</span><NumberValue value={e.amount} /></div>)}</>;
    case 'spending': return <p>{t('spendingTotals', { group: amount(data.groupTotal), share: amount(data.myShare), personal: amount(data.personal) })}</p>;
    case 'payment': return <><p>{t('exactAmount', { amount: amount(data.amount) })}</p><p>{data.payee}</p><a className="button" href={data.uri}>{t('upi')}</a><PaymentQR uri={data.uri} /></>;
    case 'personal': return <p>{t('paidDetail', { name: data.title, amount: amount(data.amount) })}</p>;
    default: return null;
  }
}
const devEnabled = () => new URLSearchParams(location.search).get('dev') === '1';
export function CommandPanel({ group, hidden = false, refresh }: { group?: Group; hidden?: boolean; refresh: () => Promise<unknown> }) {
  const [, render] = useState(0), [input, setInput] = useState(''), [busy, setBusy] = useState(false);
  const [showHelp, setShowHelp] = useState(false);
  useEffect(() => actions.subscribe(() => render(n => n + 1)), []);
  const latest = actions.history.at(-1)?.result;
  const pending = actions.pendingResult;
  const display = pending && !['clarification','unsupported','invalid'].includes(latest?.status ?? '') ? { ...pending, response: latest?.status === 'preview' ? latest.response : pending.response } : latest;
  async function run(work: () => Promise<ExecutionResult> | ExecutionResult) {
    setBusy(true);
    try { await work(); await refresh(); }
    catch { actions.report({ code: 'execution-failed', message: t('error.generic') }); }
    finally { setBusy(false); }
  }
  if (hidden) return null;
  return <section className="command-panel" aria-label={t('commandTitle')}>
    <h2>{t('commandTitle')}</h2><p className="muted">{t('commandHint')}</p>
    <form onSubmit={e => { e.preventDefault(); void run(() => actions.submit(input)); }}>
      <label className="field" htmlFor="khata-command"><span>{t('commandInput')}</span></label><textarea id="khata-command" data-testid="command-input" required maxLength={1000} value={input} onChange={e => setInput(e.target.value)} />
      <div className="actions"><button className="primary" disabled={busy}>{busy ? t('commandWorking') : t('commandSubmit')}</button><button type="button" onClick={() => setShowHelp(!showHelp)}>{t('actionHelp')}</button></div>
    </form>
    <button className="command-example" onClick={() => setInput(t(group ? 'commandGroupExample' : 'commandGlobalExample'))}>{t('commandExample', { example: t(group ? 'commandGroupExample' : 'commandGlobalExample') })}</button>
    {display && <section className="action-result" data-testid="command-result" aria-live="polite">
      <p>{display.response}</p>
      {display.preview?.before && <><h3>{t('before')}</h3><ExpenseDetails expense={display.preview.before} {...(group ? { group } : {})} /><h3>{t('after')}</h3></>}
      <ResultData data={display.data} {...(group ? { group } : {})} />
      {display.status === 'preview' && <><h3>{t('balanceChanges')}</h3>{Object.entries(display.balanceChanges).map(([id, value]) => <div className="balance-row" key={id}><span>{group?.members.find(m => m.id === id)?.name ?? id}</span><NumberValue value={value} /></div>)}
        <div className="actions"><button className="primary" disabled={busy} onClick={() => void run(() => actions.confirm(display.preview!.token))}>{t('confirmAction')}</button>{display.preview?.action.action === 'CREATE_EXPENSE' && <button disabled={busy} onClick={() => void run(() => actions.prepare({ action:'READ_ALOUD', params:{} }))}>{t('readAloud')}</button>}<button onClick={() => { actions.cancel(); document.querySelector<HTMLTextAreaElement>('.command-panel textarea')?.focus(); }}>{t('editCommand')}</button><button onClick={() => actions.cancel()}>{t('cancelAction')}</button></div></>}
      {display.issues.flatMap(issue => issue.options ?? []).map(option => <button className="full" key={option.id} disabled={busy} onClick={() => void run(() => actions.prepare(option.action))}>{option.label}</button>)}
      {display.status === 'completed' && display.undo && <button disabled={busy} onClick={() => void run(() => actions.prepare(display.undo))}>{t('undoAction')}</button>}
    </section>}
    {showHelp && <section className="action-help"><h3>{t('actionHelp')}</h3>{catalog().map(entry => <div className="ruled-row" key={entry.id}><div><strong>{entry.title}</strong><p>{entry.description}</p>{entry.implementationStatus === 'implemented' ? entry.parserSupport === 'english-subset' ? <button onClick={() => setInput(entry.examples[0]!)}>{entry.examples[0]}</button> : <p>{t('structuredOnly')}</p> : <p>{t('pending', { reason: entry.dependency ?? entry.description })}</p>}</div></div>)}</section>}
    <details><summary>{t('commandHistory')}</summary>{!actions.history.length && <p>{t('commandEmpty')}</p>}<ol className="command-history">{actions.history.map(entry => <li key={entry.id}><strong>{entry.input || actionRegistry[entry.result.actionId].title}</strong><p>{entry.result.response}</p></li>)}</ol></details>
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
