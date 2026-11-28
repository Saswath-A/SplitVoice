import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import QRCode from 'qrcode';
import {
  action, balances, DomainError, expenseReadback, explain, initialState,
  ledger, parseRupees, parseDecimalHundredths, parseShareWeight, simplifyDebts, upiPayment,
  type Expense, type Group, type Transfer, type Action, type ExecutionResult,
} from '@splitvoice/shared';
import { actions, initializeDevice, readSnapshot, settings, type Snapshot } from './data.js';
import { CommandPanel } from './CommandPanel.js';
import { amount, date } from './format.js';
import { errorText, t, type MessageKey } from './locale.js';

type Screen = 'groups' | 'ledger' | 'addExpense' | 'confirm' | 'debts' | 'settle' | 'personal' | 'explain' | 'backup';
type FormValues = { title: string; total: string; tax: string; split: 'equal' | 'exact' | 'percent' | 'shares'; payers: Record<string, string>; values: Record<string, string>; excluded: string[] };
type Pending = { expense: Expense; token: string; group: Group; actor: string; version: number; at: string };
const blankForm = (): FormValues => ({ title: '', total: '', tax: '0', split: 'equal', payers: {}, values: {}, excluded: [] });
const emptySnapshot: Snapshot = { state: initialState(), versions: {} };
class UiError extends Error { constructor(public code: string) { super(code); } }

function Money({ value, signed = false }: { value: number; signed?: boolean }) {
  return <span className={`money ${signed && value < 0 ? 'owe' : signed && value > 0 ? 'get' : ''}`}>{amount(value, signed)}</span>;
}
function Field({ label, children }: { label: string; children: ReactNode }) { return <label className="field"><span>{label}</span>{children}</label>; }
function Heading({ children }: { children: ReactNode }) { return <h1>{children}</h1>; }
function ExpenseForm({ group, initial, review, busy }: { group: Group; initial: FormValues; review: (v: FormValues) => void; busy: boolean }) {
  const [value, setValue] = useState(initial);
  const update = <K extends keyof FormValues>(key: K, next: FormValues[K]) => setValue(v => ({ ...v, [key]: next }));
  const submit = (e: FormEvent) => { e.preventDefault(); review(value); };
  return <form onSubmit={submit}>
    <Field label={t('title')}><input required value={value.title} onChange={e => update('title', e.target.value)} /></Field>
    <div className="two-fields">
      <Field label={t('total')}><input required inputMode="decimal" value={value.total} onChange={e => update('total', e.target.value)} /></Field>
      <Field label={t('tax')}><input required inputMode="decimal" value={value.tax} onChange={e => update('tax', e.target.value)} /></Field>
    </div>
    <fieldset><legend>{t('payers')}</legend>{group.members.map(member => <Field key={member.id} label={t('payerAmount', { name: member.name })}>
      <input inputMode="decimal" value={value.payers[member.id] ?? ''} onChange={e => update('payers', { ...value.payers, [member.id]: e.target.value })} />
    </Field>)}</fieldset>
    <Field label={t('split')}><select value={value.split} onChange={e => update('split', e.target.value as FormValues['split'])}>
      {(['equal', 'exact', 'percent', 'shares'] as const).map(split => <option key={split} value={split}>{t(split)}</option>)}
    </select></Field>
    <fieldset><legend>{t('exclusions')}</legend>{group.members.map(member => <label className="check" key={member.id}>
      <input type="checkbox" checked={value.excluded.includes(member.id)} onChange={e => update('excluded', e.target.checked ? [...value.excluded, member.id] : value.excluded.filter(id => id !== member.id))} />
      {t('exclude', { name: member.name })}
    </label>)}</fieldset>
    {value.split !== 'equal' && group.members.filter(m => !value.excluded.includes(m.id)).map(member => <Field key={member.id}
      label={t(`${value.split}Value` as MessageKey, { name: member.name })}>
      <input required inputMode="decimal" value={value.values[member.id] ?? ''} onChange={e => update('values', { ...value.values, [member.id]: e.target.value })} />
    </Field>)}
    <button className="primary full" disabled={busy}>{t('preview')}</button>
  </form>;
}

function Settlement({ transfer, group, paid, busy }: { transfer: Transfer; group: Group; paid: () => void; busy: boolean }) {
  const [payee, setPayee] = useState('');
  const [qr, setQr] = useState('');
  const [paymentError, setPaymentError] = useState('');
  const recipient = group.members.find(m => m.id === transfer.to)!;
  let link = '';
  try { if (payee) link = upiPayment(payee.trim(), recipient.name, transfer.amount); } catch { /* A valid link is shown only for valid input. */ }
  useEffect(() => {
    let current = true;
    setQr(''); setPaymentError('');
    if (link) QRCode.toDataURL(link, { width: 240, margin: 4, color: { dark: '#1B1A17', light: '#FBF8F1' } })
      .then(url => { if (current) setQr(url); }).catch(() => { if (current) setPaymentError(t('error.generic')); });
    return () => { current = false; };
  }, [link]);
  return <>
    <p>{t('transfer', { from: group.members.find(m => m.id === transfer.from)!.name, to: recipient.name })}</p>
    <div className="settle-amount"><Money value={transfer.amount} /></div>
    <p>{t('payeeIdentity', { name: recipient.name })}</p>
    <Field label={t('payee')}><input autoCapitalize="none" autoComplete="off" value={payee} onChange={e => setPayee(e.target.value)} /></Field>
    <p className="muted">{t('payeeHint')}</p>
    {link && <div className="upi"><a className="button primary" href={link}>{t('upi')}</a>{qr && <img width="240" height="240" src={qr} alt={t('qr')} />}</div>}
    {paymentError && <p role="alert">{paymentError}</p>}
    <p>{t('settleNote')}</p>
    <button className="primary full" disabled={busy} onClick={paid}>{t('markPaid')}</button>
  </>;
}

export function App() {
  const [snapshot, setSnapshot] = useState(emptySnapshot);
  const [ready, setReady] = useState(false);
  const [screen, setScreen] = useState<Screen>('groups');
  const [groupId, setGroupId] = useState('');
  const [memberId, setMemberId] = useState('');
  const [persistent, setPersistent] = useState('requesting');
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [groupName, setGroupName] = useState('');
  const [memberName, setMemberName] = useState('');
  const [form, setForm] = useState(blankForm);
  const [pending, setPending] = useState<Pending>();
  const [transfer, setTransfer] = useState<Transfer>();
  const [personalTitle, setPersonalTitle] = useState('');
  const [personalAmount, setPersonalAmount] = useState('');
  const [importData, setImportData] = useState('');
  const [importName, setImportName] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const state = snapshot.state;
  const group = state.groups[groupId];
  const actor = group?.members.find(m => m.id === memberId)?.id ?? group?.members[0]?.id ?? 'local-user';
  const actorName = group?.members.find(m => m.id === actor)?.name ?? t('personal');

  const reload = async () => { const next = await readSnapshot(); setSnapshot(next); return next; };
  const act = async (operation: () => Promise<void> | void) => {
    setBusy(true); setError(''); setNotice('');
    try { await operation(); }
    catch (reason) { setError(reason instanceof DomainError || reason instanceof UiError ? errorText(reason.code) : t('error.generic')); }
    finally { setBusy(false); }
  };
  useEffect(() => {
    let mounted = true;
    void initializeDevice().then(storage => { if (mounted) setPersistent(storage); }).catch(() => { if (mounted) setPersistent('unavailable'); });
    Promise.all([readSnapshot(), settings.get('selectedGroup'), settings.get('selectedMember')])
      .then(([next, selectedGroup, selectedMember]) => {
        if (!mounted) return;
        setSnapshot(next); setGroupId(selectedGroup?.value ?? ''); setMemberId(selectedMember?.value ?? ''); setReady(true);
      }).catch(() => { if (mounted) setError(t('error.generic')); });
    return () => { mounted = false; };
  }, []);
  useEffect(() => {
    if (!('speechSynthesis' in window)) return;
    const update = () => setVoices(window.speechSynthesis.getVoices());
    update(); window.speechSynthesis.addEventListener('voiceschanged', update);
    return () => window.speechSynthesis.removeEventListener('voiceschanged', update);
  }, []);

  const navigate = (next: Screen) => { setScreen(next); setError(''); setNotice(''); };
  const openGroup = async (id: string) => {
    setGroupId(id); await settings.put({ key: 'selectedGroup', value: id }); navigate('ledger');
  };
  useEffect(() => {
    actions.setScope({ ...(groupId ? { groupId } : {}), actor, now: new Date().toISOString(), timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, locale: 'en', currency: 'INR' });
  }, [groupId, actor]);
  useEffect(() => {
    actions.setEffects(async effect => {
      if (effect.kind === 'switch-group') await openGroup(effect.groupId);
      if (effect.kind === 'set-user') { setMemberId(effect.memberId); await settings.put({ key: 'selectedMember', value: effect.memberId }); }
      if (effect.kind === 'navigate') navigate(effect.screen as Screen);
      if (effect.kind === 'export') downloadBackup(effect.json);
      if (effect.kind === 'read-aloud') speak(effect.speech);
    });
  });
  const checked = (result: ExecutionResult) => {
    if (!['completed', 'preview'].includes(result.status)) {
      if (result.status === 'stale') throw new DomainError('stale-version');
      throw new UiError(result.issues[0]?.code ?? 'invalid-command');
    }
    return result;
  };
  const execute = async (payload: Record<string, unknown>, _scoped = true) => {
    const { type, ...params } = payload;
    const ids: Record<string, Action['action']> = { CreateGroup: 'CREATE_GROUP', AddMember: 'ADD_MEMBER', MarkPaid: 'RECORD_SETTLEMENT', Undo: 'UNDO_LAST_ACTION', LogPersonal: 'ADD_PERSONAL_EXPENSE' };
    const lastExpense = type === 'Undo' && !state.drafts[groupId] ? [...ledger(state, groupId)].reverse().find(e => e.type === 'expense' && !state.expenses[e.expenseId!]!.reversed) : undefined;
    if (type === 'Undo' && !state.drafts[groupId] && !lastExpense) throw new DomainError('nothing-to-undo');
    let result = checked(await actions.prepare(lastExpense ? action('REVERSE_EXPENSE', { expense: lastExpense.expenseId! }) : { action: ids[String(type)], params }));
    if (result.status === 'preview') {
      if (!window.confirm(t('commandConfirm', { response: result.response }))) { actions.cancel(); return result; }
      result = checked(await actions.confirm(result.preview!.token));
    }
    await reload(); return result;
  };
  const review = (value: FormValues) => void act(async () => {
    if (!group?.members.length) throw new DomainError('unknown-member');
    const payers = group.members.map(m => ({ member: m.id, amount: parseRupees(value.payers[m.id] || '0') })).filter(p => p.amount > 0);
    const proposed = { action: 'CREATE_EXPENSE', params: { title: value.title, total: parseRupees(value.total), tax: parseRupees(value.tax),
      payers, sharedBy: [], excluded: value.excluded, split: value.split,
      ...(value.split !== 'equal' ? { values: Object.fromEntries(group.members.filter(m => !value.excluded.includes(m.id)).map(m => [m.id,
        value.split === 'shares' ? parseShareWeight(value.values[m.id] ?? '') : parseDecimalHundredths(value.values[m.id] ?? '')])) } : {}),
    } };
    const result = checked(await actions.prepare(proposed));
    if (!result.preview?.after) throw new DomainError('invalid-command');
    setForm(value); setPending({ expense: result.preview.after, token: result.preview.token, actor, group, version: snapshot.versions[groupId]!, at: result.preview.at }); navigate('confirm');
  });
  const save = () => void act(async () => {
    if (!pending) return;
    checked(await actions.confirm(pending.token));
    await reload(); setPending(undefined); navigate('ledger');
  });
  const readAloud = () => {
    if (!pending) return;
    const readback = expenseReadback(pending.expense, pending.group, pending.actor);
    speak(readback.speech);
  };
  const speak = (speech: string) => {
    const available = 'speechSynthesis' in window ? window.speechSynthesis.getVoices() : [];
    const voice = available.find(v => v.lang.toLowerCase() === 'en-in') ?? available.find(v => /^en(?:-|$)/i.test(v.lang));
    if (!voice) { setNotice(t('noEnglishVoice')); return; }
    const utterance = new SpeechSynthesisUtterance(speech);
    utterance.lang = 'en-IN'; utterance.voice = voice;
    utterance.onerror = () => setNotice(t('speechFailed'));
    window.speechSynthesis.cancel(); window.speechSynthesis.speak(utterance); setNotice(t('speaking'));
  };
  const exportBackup = async () => { checked(await actions.prepare(action('EXPORT_BACKUP', {}))); };
  const downloadBackup = (json: string) => {
    const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
    const anchor = document.createElement('a'); anchor.href = url; anchor.download = 'splitvoice-backup.json'; anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000); setNotice(t('exported'));
  };
  const currentBalances = group ? balances(state, groupId) : {};
  const readback = pending ? expenseReadback(pending.expense, pending.group, pending.actor) : undefined;

  return <div className="app">
    <header className="masthead"><a href="#" onClick={e => { e.preventDefault(); navigate('groups'); }}>{t('app')}</a><span>{t('tagline')}</span></header>
    <nav className="global-nav" aria-label={t('app')}>{(['groups', 'personal', 'backup'] as const).map(next => <button key={next} aria-current={screen === next ? 'page' : undefined} onClick={() => navigate(next)}>{t(next)}</button>)}</nav>
    <main aria-busy={busy}>
      {error && <p className="message" role="alert">{error}</p>}
      {notice && <p className="message" role="status">{notice}</p>}
      {!ready ? <><p>{t('loading')}</p>{error && <button onClick={() => location.reload()}>{t('retry')}</button>}</> : <>
        {group && !['groups', 'backup'].includes(screen) && <div className="group-context"><span>{group.name}</span>
          {screen !== 'confirm' && <Field label={t('selectedMember')}><select value={actor} onChange={e => void act(async () => { checked(await actions.prepare(action('SET_CURRENT_USER', { member: e.target.value }))); })}>
            {group.members.map(m => <option value={m.id} key={m.id}>{m.name}</option>)}
          </select></Field>}
        </div>}
        {group && !['groups', 'ledger', 'backup', 'personal', 'confirm'].includes(screen) && <button className="back" onClick={() => navigate('ledger')}>{t('back')}</button>}

        <CommandPanel {...(group ? { group } : {})} hidden={screen === 'confirm'} refresh={reload} />
        {screen === 'groups' && <>
          <Heading>{t('groups')}</Heading>
          {!Object.keys(state.groups).length && <p className="empty">{t('emptyGroups')}</p>}
          <div className="group-list">{Object.values(state.groups).map(g => <button className="group-row" key={g.id} aria-label={t('openGroup', { name: g.name })} onClick={() => void act(async () => { checked(await actions.prepare(action('SWITCH_GROUP', { group: g.id }))); })}>
            <strong>{g.name}</strong><span>{t('groupSummary', { count: g.members.length })}</span>
          </button>)}</div>
          <form onSubmit={e => { e.preventDefault(); void act(async () => {
            const result = await execute({ type: 'CreateGroup', name: groupName }, false);
            setGroupName(''); await openGroup(result.entities.groupId!);
          }); }}><Field label={t('groupName')}><input required value={groupName} onChange={e => setGroupName(e.target.value)} /></Field><button className="primary" disabled={busy}>{t('createGroup')}</button></form>
        </>}

        {screen === 'ledger' && group && <>
          <Heading>{t('ledger')}</Heading>
          <section aria-label={t('balances')} className="balance-strip">{group.members.map(m => <div className="balance-row" data-testid="balance-row" key={m.id}><span>{m.name}</span><Money value={currentBalances[m.id]!} signed /></div>)}</section>
          <div className="actions"><button className="primary" disabled={!group.members.length || busy} onClick={() => { setForm(blankForm()); navigate('addExpense'); }}>{t('addExpense')}</button><button disabled={busy} onClick={() => void act(async () => { await execute({ type: 'Undo' }); })}>{t('undo')}</button></div>
          <nav className="group-nav">{(['debts', 'explain'] as const).map(next => <button key={next} disabled={next === 'explain' && !group.members.length} onClick={() => navigate(next)}>{t(next)}</button>)}<button onClick={() => void act(async () => { await reload(); })}>{t('refresh')}</button></nav>
          <ol className="ledger-tape">{ledger(state, groupId).map(entry => {
            const expense = entry.expenseId ? state.expenses[entry.expenseId]!.expense : undefined;
            return <li key={entry.eventId} className="ledger-entry"><div><span className="muted">{date(entry.at)}</span><strong>{expense?.title ?? t('payment')}</strong><span>{t(entry.type)}</span></div><Money value={expense?.total ?? entry.deltas[actor] ?? 0} /></li>;
          })}</ol>
          {!ledger(state, groupId).length && <p className="empty">{t('emptyLedger')}</p>}
          <section className="members"><h2>{t('members')}</h2>{!group.members.length && <p>{t('addMemberFirst')}</p>}<ul>{group.members.map(m => <li key={m.id}>{m.name}</li>)}</ul>
            <form onSubmit={e => { e.preventDefault(); void act(async () => { await execute({ type: 'AddMember', name: memberName }); setMemberName(''); }); }}>
              <Field label={t('memberName')}><input required value={memberName} onChange={e => setMemberName(e.target.value)} /></Field><button disabled={busy}>{t('addMember')}</button>
            </form>
          </section>
        </>}

        {screen === 'addExpense' && group && <><Heading>{t('addExpense')}</Heading><ExpenseForm group={group} initial={form} review={review} busy={busy} /></>}
        {screen === 'confirm' && pending && <>
          <Heading>{t('confirm')}</Heading>
          <section className="confirm-slip">
            <h2>{t('dateTitle', { title: pending.expense.title.toLocaleUpperCase('en'), date: date(pending.at) })}</h2>
            <dl><dt>{t('paid')}</dt><dd>{pending.expense.payers.map(p => t('paidDetail', { name: pending.group.members.find(m => m.id === p.member)!.name, amount: amount(p.amount) })).concat(t('paidTotal', { amount: amount(pending.expense.total) })).join(' / ')}</dd>
              <dt>{t('leftOut')}</dt><dd>{pending.expense.excluded.map(id => pending.group.members.find(m => m.id === id)!.name).join(', ') || t('none')}</dd>
              <dt>{t('splitLabel')}</dt><dd>{t('splitCount', { type: t(pending.expense.split), count: pending.group.members.filter(m => !pending.expense.excluded.includes(m.id)).length })}</dd></dl>
            <div className="slip-balances">{pending.group.members.filter(m => !pending.expense.excluded.includes(m.id) || pending.expense.deltas[m.id] !== 0).map(m => <div className="balance-row" key={m.id}><span>{m.name}</span><Money value={pending.expense.deltas[m.id]!} signed /></div>)}</div>
            <p className="readback" data-testid="readback">{readback?.text}</p>
            <div className="slip-actions"><button onClick={() => navigate('addExpense')}>{t('edit')}</button><button onClick={readAloud}>{t('readAloud')}</button><button className="primary" disabled={busy} onClick={save}>{t('save')}</button></div>
          </section>
        </>}

        {screen === 'debts' && group && <><Heading>{t('debts')}</Heading><p className="muted">{t('heuristic')}</p>
          {!simplifyDebts(currentBalances).length && <p className="empty">{t('noDebts')}</p>}
          {simplifyDebts(currentBalances).map(p => <div className="debt-row" key={`${p.from}:${p.to}`}><div><span>{t('transfer', { from: group.members.find(m => m.id === p.from)!.name, to: group.members.find(m => m.id === p.to)!.name })}</span><Money value={p.amount} /></div><button aria-label={t('settleTransfer', { from: group.members.find(m => m.id === p.from)!.name, to: group.members.find(m => m.id === p.to)!.name })} onClick={() => { setTransfer(p); navigate('settle'); }}>{t('settle')}</button></div>)}
        </>}
        {screen === 'settle' && group && transfer && <><Heading>{t('settle')}</Heading><Settlement transfer={transfer} group={group} busy={busy} paid={() => void act(async () => { await execute({ type: 'MarkPaid', ...transfer }); navigate('ledger'); })} /></>}
        {screen === 'explain' && group && group.members.length > 0 && <><Heading>{t('explain')}</Heading><p>{t('explanation', { name: actorName })}</p><div className="explain-total"><Money value={explain(state, groupId, actor).balance} signed /></div>
          {!explain(state, groupId, actor).entries.length && <p>{t('noExplanation')}</p>}
          {explain(state, groupId, actor).entries.map(entry => <div className="ruled-row" key={entry.eventId}><span>{entry.expenseId ? state.expenses[entry.expenseId]!.expense.title : t('payment')}<small>{t(entry.type)}</small></span><Money value={entry.amount} signed /></div>)}
        </>}
        {screen === 'personal' && <><Heading>{t('personal')}</Heading><p>{t('personalOwner', { name: actorName })}</p>
          {!state.personal.filter(p => p.actor === actor).length && <p className="empty">{t('noPersonal')}</p>}
          {state.personal.filter(p => p.actor === actor).map(p => <div className="ruled-row" key={p.eventId}><span>{p.title}<small>{date(p.at)}</small></span><Money value={p.amount} /></div>)}
          <form onSubmit={e => { e.preventDefault(); void act(async () => { await execute({ type: 'LogPersonal', title: personalTitle, amount: parseRupees(personalAmount) }, false); setPersonalTitle(''); setPersonalAmount(''); }); }}>
            <Field label={t('title')}><input required value={personalTitle} onChange={e => setPersonalTitle(e.target.value)} /></Field><Field label={t('amount')}><input required inputMode="decimal" value={personalAmount} onChange={e => setPersonalAmount(e.target.value)} /></Field><button className="primary" disabled={busy}>{t('logPersonal')}</button>
          </form>
        </>}
        {screen === 'backup' && <><Heading>{t('backup')}</Heading><p>{t('importWarning')}</p><button disabled={busy} onClick={() => void act(exportBackup)}>{t('export')}</button>
          <div className="backup-import"><Field label={t('importFile')}><input type="file" accept=".json,application/json" onChange={e => { const file = e.target.files?.[0]; if (file) void act(async () => { setImportData(await file.text()); setImportName(file.name); setConfirmed(false); }); }} /></Field>
            {importData && <><p>{t('fileReady', { name: importName })}</p><button disabled={busy} onClick={() => void act(exportBackup)}>{t('exportOffer')}</button><label className="check"><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} />{t('confirmReplace')}</label>
              <button className="primary full" disabled={!confirmed || busy} onClick={() => void act(async () => { const preview = await actions.prepare(action('IMPORT_BACKUP', { json: importData })); if (preview.status !== 'preview') throw new UiError('invalid-import'); const result = await actions.confirm(preview.preview!.token); if (result.status !== 'completed') throw new UiError(result.status === 'stale' ? 'stale-version' : 'invalid-import'); await reload(); setPending(undefined); setConfirmed(false); setImportData(''); setNotice(t('imported')); })}>{t('replace')}</button></>}
          </div>
        </>}
      </>}
    </main>
    <footer><p>{t('storageTitle')}<br />{t(`storage.${persistent}` as MessageKey)}</p><p className="voice-check">{t('voices', { voices: voices.length ? voices.map(v => t('voice', { name: v.name, lang: v.lang })).join('; ') : t('noVoices') })}</p><span>{t('currency')}</span></footer>
  </div>;
}
