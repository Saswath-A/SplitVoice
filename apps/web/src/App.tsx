import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import QRCode from 'qrcode';
import {
  action, balances, DomainError, expenseReadback, explain, initialState,
  ledger, parseRupees, parseDecimalHundredths, parseShareWeight, simplifyDebts, upiPayment,
  type Expense, type Group, type Transfer, type Action, type ExecutionResult,
} from '@splitvoice/shared';
import { actions, COMMON_GROUP_NAMES, ensureCommonGroupsSeeded, initializeDevice, readSnapshot, resetAndSeedCommonGroups, settings, store, type Snapshot } from './data.js';
import { proxy } from './ai-client.js';
import { AiSettings } from './AiSettings.js';
import { CommandPanel } from './CommandPanel.js';
import { computePersonalSummary } from './personal-summary.js';
import { availableMembersForGroup, computePeopleBalances, normalizeNameKey, saveMemberToDirectory, syncMembersFromState, type SavedMember } from './members-db.js';
import { SarvamLiveTranscriber } from './live-transcriber.js';
import { parseVcfContacts } from './ui/vcard.js';
import { BrandMark, BrandWordmark, IconContacts, IconGroups, IconMic, IconPersonal, IconReceipt, IconStop, IconStore, IconWallet } from './ui/Icons.js';
import { amount, date } from './format.js';
import { errorText, t, type MessageKey } from './locale.js';

import type { DiagnosticReview } from './VoiceStudio.js';
type Screen = 'settings' | 'groups' | 'people' | 'ledger' | 'addExpense' | 'confirm' | 'debts' | 'settle' | 'personal' | 'explain' | 'backup';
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
  return <form className="md3-card" onSubmit={submit}>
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
    if (link) QRCode.toDataURL(link, { width: 240, margin: 4, color: { dark: '#0F172A', light: '#FFFFFF' } })
      .then(url => { if (current) setQr(url); }).catch(() => { if (current) setPaymentError(t('error.generic')); });
    return () => { current = false; };
  }, [link]);
  return <div className="md3-card">
    <p>{t('transfer', { from: group.members.find(m => m.id === transfer.from)!.name, to: recipient.name })}</p>
    <div className="settle-amount"><Money value={transfer.amount} /></div>
    <p>{t('payeeIdentity', { name: recipient.name })}</p>
    <Field label={t('payee')}><input autoCapitalize="none" autoComplete="off" value={payee} onChange={e => setPayee(e.target.value)} /></Field>
    <p className="muted">{t('payeeHint')}</p>
    {link && <div className="upi"><a className="button primary" href={link}>{t('upi')}</a>{qr && <img width="240" height="240" src={qr} alt={t('qr')} />}</div>}
    {paymentError && <p role="alert">{paymentError}</p>}
    <p>{t('settleNote')}</p>
    <button className="primary full" disabled={busy} onClick={paid}>{t('markPaid')}</button>
  </div>;
}

export function App() {
  const [snapshot, setSnapshot] = useState(emptySnapshot);
  const [ready, setReady] = useState(false);
  const [showSplash, setShowSplash] = useState(() => !navigator.webdriver);
  const [onboarded, setOnboarded] = useState(() => Boolean(navigator.webdriver));
  const [displayNameInput, setDisplayNameInput] = useState('You');
  const [upiInput, setUpiInput] = useState('');

  const [screen, setScreen] = useState<Screen>('groups');
  const [groupId, setGroupId] = useState('');
  const [memberId, setMemberId] = useState('');
  const [persistent, setPersistent] = useState('requesting');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  const [groupName, setGroupName] = useState('');
  const [groupMembersInput, setGroupMembersInput] = useState('');
  const [memberName, setMemberName] = useState('');
  const [selectedExistingMember, setSelectedExistingMember] = useState('');
  const [directory, setDirectory] = useState<SavedMember[]>([]);
  const [personName, setPersonName] = useState('');
  const [contactSearch, setContactSearch] = useState('');
  const [contactFilter, setContactFilter] = useState<'all' | 'vendor' | 'person'>('all');
  const [targetGroupByPerson, setTargetGroupByPerson] = useState<Record<string, string>>({});

  const [form, setForm] = useState(blankForm);
  const [pending, setPending] = useState<Pending>();
  const [diagnosticReview, setDiagnosticReview] = useState<DiagnosticReview>();
  const [transfer, setTransfer] = useState<Transfer>();
  const [personalTitle, setPersonalTitle] = useState('');
  const [personalAmount, setPersonalAmount] = useState('');
  const [importData, setImportData] = useState('');
  const [importName, setImportName] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [voiceOpen, setVoiceOpen] = useState(false);
  const [fieldListening, setFieldListening] = useState<'groupName' | 'groupMembers' | null>(null);
  const [sttLang, setSttLang] = useState('auto');
  const [, renderProxy] = useState(0);

  const fieldSpeech = useRef<SarvamLiveTranscriber | undefined>(undefined);
  const vcfInput = useRef<HTMLInputElement>(null);

  const state = snapshot.state;
  const group = state.groups[groupId];
  const actor = group?.members.find(m => m.id === memberId)?.id ?? group?.members[0]?.id ?? 'local-user';
  const actorName = group?.members.find(m => m.id === actor)?.name ?? (displayNameInput.trim() || t('personal'));

  useEffect(() => proxy.subscribe(() => renderProxy(n => n + 1)), []);
  useEffect(() => {
    if (!showSplash) return;
    const timer = setTimeout(() => setShowSplash(false), 750);
    return () => clearTimeout(timer);
  }, [showSplash]);
  useEffect(() => () => { fieldSpeech.current?.cancel(); }, []);

  const reload = async () => {
    const next = await readSnapshot();
    setSnapshot(next);
    try { setDirectory(await syncMembersFromState(next.state)); } catch { /* Optional directory */ }
    return next;
  };
  const act = async (operation: () => Promise<void> | void) => {
    setBusy(true); setError(''); setNotice('');
    try { await operation(); }
    catch (reason) { setError(reason instanceof DomainError || reason instanceof UiError ? errorText(reason.code) : t('error.generic')); }
    finally { setBusy(false); }
  };

  useEffect(() => {
    let mounted = true;
    void initializeDevice().then(storage => { if (mounted) setPersistent(storage); }).catch(() => { if (mounted) setPersistent('unavailable'); });
    void (async () => {
      try {
        const [onb, savedDisplay] = await Promise.all([settings.get('onboarded'), settings.get('displayName')]);
        if (mounted && (onb?.value === '1' || navigator.webdriver)) setOnboarded(true);
        if (mounted && savedDisplay?.value) setDisplayNameInput(savedDisplay.value);
        await ensureCommonGroupsSeeded(savedDisplay?.value || proxy.config.selfName || 'You');
        const [next, selectedGroup, selectedMember] = await Promise.all([readSnapshot(), settings.get('selectedGroup'), settings.get('selectedMember')]);
        if (!mounted) return;
        setSnapshot(next); setGroupId(selectedGroup?.value ?? ''); setMemberId(selectedMember?.value ?? ''); setReady(true);
        void syncMembersFromState(next.state).then(rows => { if (mounted) setDirectory(rows); }).catch(() => {});
      } catch { if (mounted) setError(t('error.generic')); }
    })();
    return () => { mounted = false; };
  }, []);

  const screenRef = useRef<Screen>('groups'), backStack = useRef<Screen[]>([]);
  const navigate = (next: Screen) => { if (next !== screenRef.current) backStack.current.push(screenRef.current); screenRef.current = next; setScreen(next); setError(''); setNotice(''); };
  const openGroup = async (id: string) => {
    setGroupId(id); await settings.put({ key: 'selectedGroup', value: id }); navigate('ledger');
  };

  useEffect(() => {
    actions.setScope({ ...(groupId ? { groupId } : {}), actor, now: new Date().toISOString(), timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, locale: 'en', currency: 'INR' });
  }, [groupId, actor]);

  useEffect(() => {
    actions.setEffects(async effect => {
      if (effect.kind === 'switch-group') { await reload(); await openGroup(effect.groupId); }
      if (effect.kind === 'activate-group') { await reload(); setGroupId(effect.groupId); setMemberId(effect.memberId); await settings.bulkPut([{ key: 'selectedGroup', value: effect.groupId }, { key: 'selectedMember', value: effect.memberId }]); navigate('ledger'); }
      if (effect.kind === 'set-user') { setMemberId(effect.memberId); await settings.put({ key: 'selectedMember', value: effect.memberId }); }
      if (effect.kind === 'navigate') { if (effect.screen === 'back') { const prior = backStack.current.pop() ?? 'groups'; screenRef.current = prior; setScreen(prior); } else navigate(effect.screen as Screen); }
      if (effect.kind === 'export') downloadBackup(effect.json);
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
    const proposed = {
      action: 'CREATE_EXPENSE', params: {
        title: value.title, total: parseRupees(value.total), tax: parseRupees(value.tax),
        payers, sharedBy: [], excluded: value.excluded, split: value.split,
        ...(value.split !== 'equal' ? {
          values: Object.fromEntries(group.members.filter(m => !value.excluded.includes(m.id)).map(m => [m.id,
            value.split === 'shares' ? parseShareWeight(value.values[m.id] ?? '') : parseDecimalHundredths(value.values[m.id] ?? '')]))
        } : {}),
      }
    };
    const result = checked(await actions.prepare(proposed));
    if (!result.preview?.after) throw new DomainError('invalid-command');
    setForm(value); setPending({ expense: result.preview.after, token: result.preview.token, actor, group, version: snapshot.versions[groupId]!, at: result.preview.at }); navigate('confirm');
  });

  const save = () => void act(async () => {
    if (!pending) return;
    checked(await actions.confirm(pending.token));
    await reload(); setPending(undefined); navigate('ledger');
  });

  const exportBackup = async () => { checked(await actions.prepare(action('EXPORT_BACKUP', {}))); };
  const downloadBackup = (json: string) => {
    const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
    const anchor = document.createElement('a'); anchor.href = url; anchor.download = 'splitvoice-backup.json'; anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000); setNotice(t('exported'));
  };

  const speakField = (target: 'groupName' | 'groupMembers') => {
    if (fieldListening === target) { fieldSpeech.current?.stop(); return; }
    fieldSpeech.current?.cancel();
    setFieldListening(target);
    const tr = new SarvamLiveTranscriber({
      onState: next => { if (next === 'idle' || next === 'error') setFieldListening(null); },
      onText: text => { if (target === 'groupName') setGroupName(text); else setGroupMembersInput(text); },
      onComplete: text => { if (target === 'groupName') setGroupName(text); else setGroupMembersInput(text); setFieldListening(null); },
      onError: () => setFieldListening(null),
    }, true);
    fieldSpeech.current = tr;
    void tr.start();
  };

  const loadDemoData = () => void act(async () => {
    const targetGroup = Object.values(state.groups)[0];
    if (!targetGroup) return;
    const existingNames = new Set(targetGroup.members.map(m => normalizeNameKey(m.name)));
    for (const demoName of ['Rahul', 'Priya']) {
      if (!existingNames.has(normalizeNameKey(demoName))) {
        await store.execute({ type: 'AddMember', source: 'ui', actor: 'local-user', idempotencyKey: crypto.randomUUID(), groupId: targetGroup.id, name: demoName }, { expectedVersion: await store.version(targetGroup.id) });
      }
    }
    const latest = await readSnapshot();
    const g = latest.state.groups[targetGroup.id]!;
    const payer = g.members[0]!;
    await openGroup(g.id);
    const prep = await actions.prepare({ action: 'CREATE_EXPENSE', group: g.id, params: { title: 'Groceries Basket', total: 90000, tax: 0, service: 0, tip: 0, payers: [{ member: payer.id, amount: 90000 }], sharedBy: g.members.map(m => m.id), excluded: [], split: 'equal' } });
    if (prep.status === 'preview') await actions.confirm(prep.preview!.token);
    await reload();
    setNotice(t('demoLoaded', { group: g.name }));
  });

  const handleImportContacts = async () => {
    const nav = navigator as Navigator & { contacts?: { select: (props: string[], opts?: { multiple?: boolean }) => Promise<{ name?: string[] }[]> } };
    if (nav.contacts?.select) {
      try {
        const picked = await nav.contacts.select(['name'], { multiple: true });
        for (const c of picked) {
          const n = c.name?.[0]?.trim();
          if (n) await saveMemberToDirectory(n, { kind: 'person' });
        }
        setDirectory(await syncMembersFromState(state));
        return;
      } catch { /* Fall back to .vcf file picker */ }
    }
    vcfInput.current?.click();
  };

  const currentBalances = group ? balances(state, groupId) : {};
  const readback = pending ? expenseReadback(pending.expense, pending.group, pending.actor) : undefined;
  const myBalanceInGroup = group ? (currentBalances[actor] ?? 0) : 0;

  if (showSplash) {
    return <div className="center-screen">
      <div className="splash-card" role="status" aria-live="polite">
        <div className="brand-hero-mark"><BrandMark size={72} /></div>
        <h1><BrandWordmark /></h1>
        <p className="muted">{t('tagline')}</p>
        <div className="progress-track"><div className="progress-fill" /></div>
      </div>
    </div>;
  }

  if (!onboarded) {
    return <div className="center-screen">
      <div className="onboarding-card">
        <div className="brand-hero-mark"><BrandMark size={64} /></div>
        <h1>{t('welcomeTitle')}</h1>
        <p className="subtitle">{t('welcomeSubtitle')}</p>
        <form onSubmit={e => {
          e.preventDefault();
          void act(async () => {
            await settings.bulkPut([
              { key: 'onboarded', value: '1' },
              { key: 'displayName', value: displayNameInput.trim() || 'You' },
              ...(upiInput.trim() ? [{ key: 'upiId', value: upiInput.trim() }] : []),
            ]);
            setOnboarded(true);
          });
        }}>
          <Field label={t('displayNameLabel')}><input required value={displayNameInput} onChange={e => setDisplayNameInput(e.target.value)} /></Field>
          <Field label={t('upiIdOptional')}><input placeholder="name@upi" value={upiInput} onChange={e => setUpiInput(e.target.value)} /></Field>
          <button type="submit" className="primary full">{t('getStarted')}</button>
        </form>
        <button type="button" className="full" style={{ marginTop: 10 }} onClick={() => void act(async () => {
          await settings.put({ key: 'onboarded', value: '1' });
          setOnboarded(true);
          await loadDemoData();
        })}>{t('loadDemo')}</button>
      </div>
    </div>;
  }

  return <div className={screen === 'settings' ? 'app app-studio' : 'app'}>
    <header className="md3-appbar">
      <a className="appbar-brand" href="#" aria-label={t('app')} onClick={e => { e.preventDefault(); navigate('groups'); }}>
        <BrandMark size={34} />
        <BrandWordmark />
      </a>
      <div className="appbar-actions">
        <span className={`llm-pill ${proxy.config.intent.model ? '' : 'basic'}`}>
          {proxy.config.intent.model ? `${proxy.config.intent.provider}/${proxy.config.intent.model}` : t('aiNoModel')}
        </span>
        <select aria-label={t('aiLanguage')} value={sttLang} onChange={e => {
          const val = e.target.value;
          setSttLang(val);
          proxy.config.stt.autoDetect = val === 'auto';
          if (val !== 'auto') proxy.config.stt.language = val;
        }}>
          <option value="auto">{t('langAuto')}</option>
          <option value="ta-IN">ta-IN</option>
          <option value="hi-IN">hi-IN</option>
          <option value="en-IN">en-IN</option>
        </select>
        <button type="button" onClick={() => { if (!group && Object.values(state.groups)[0]) void openGroup(Object.values(state.groups)[0]!.id); setVoiceOpen(v => !v); }}>{t('voiceBtn')}</button>
        <button type="button" aria-label={t('settings')} onClick={() => navigate('settings')}>{t('settings')}</button>
        <button type="button" onClick={() => void loadDemoData()}>{t('demoBtn')}</button>
        <button type="button" onClick={() => void act(async () => { await resetAndSeedCommonGroups(displayNameInput || 'You'); setGroupId(''); setMemberId(''); await reload(); setNotice(t('resetDone')); })}>{t('resetBtn')}</button>
      </div>
    </header>

    <main aria-busy={busy}>
      {error && <p className="message" role="alert">{error}</p>}
      {notice && <p className="message" role="status">{notice}</p>}
      {!ready ? <><p>{t('loading')}</p>{error && <button onClick={() => location.reload()}>{t('retry')}</button>}</> : <>
        {group && !['groups', 'backup', 'people', 'personal'].includes(screen) && <div className="group-context">
          <span>{group.name}</span>
          {screen !== 'confirm' && <Field label={t('selectedMember')}><select value={actor} onChange={e => void act(async () => { checked(await actions.prepare(action('SET_CURRENT_USER', { member: e.target.value }))); })}>
            {group.members.map(m => <option value={m.id} key={m.id}>{m.name}</option>)}
          </select></Field>}
        </div>}

        {group && ['addExpense', 'debts', 'settle', 'explain'].includes(screen) && <button className="back" onClick={() => navigate('ledger')}>{t('back')}</button>}

        {screen === 'settings' && <AiSettings {...(group ? { group } : {})} identity={actor} onExit={() => navigate(group ? 'ledger' : 'groups')} onReview={review => { setDiagnosticReview(review); navigate(group ? 'ledger' : 'groups'); }} />}

        {screen === 'groups' && <div className="groups-workspace">
          <div className="groups-main">
            <Heading>{t('groups')}</Heading>
            {!Object.keys(state.groups).length && <p className="empty">{t('emptyGroups')}</p>}
            <div className="group-list">{Object.values(state.groups).map(g => <button className="group-row" key={g.id} aria-label={t('openGroup', { name: g.name })} onClick={() => void act(async () => { checked(await actions.prepare(action('SWITCH_GROUP', { group: g.id }))); })}>
              <strong>{g.name}</strong><span>{t('groupSummary', { count: g.members.length })}</span>
            </button>)}</div>
          </div>
          <div className="groups-create">
            <form onSubmit={e => {
              e.preventDefault();
              void act(async () => {
                const result = await execute({ type: 'CreateGroup', name: groupName }, false);
                const newGid = result.entities.groupId!;
                const extraNames = groupMembersInput.split(',').map(s => s.trim()).filter(Boolean);
                for (const mName of extraNames) {
                  await saveMemberToDirectory(mName, { kind: 'person' });
                  await store.execute({ type: 'AddMember', source: 'ui', actor: 'local-user', idempotencyKey: crypto.randomUUID(), groupId: newGid, name: mName }, { expectedVersion: await store.version(newGid) });
                }
                setGroupName(''); setGroupMembersInput(''); await reload(); await openGroup(newGid);
              });
            }}>
              <Field label={t('groupName')}>
                <div className="field-with-mic">
                  <input required value={groupName} onChange={e => setGroupName(e.target.value)} />
                  <button type="button" onClick={() => speakField('groupName')}><IconMic size={16} />{fieldListening === 'groupName' ? t('stopSpeaking') : t('speakField')}</button>
                </div>
              </Field>
              <Field label={t('membersInputLabel')}>
                <div className="field-with-mic">
                  <input value={groupMembersInput} onChange={e => setGroupMembersInput(e.target.value)} placeholder="Rahul, Priya" />
                  <button type="button" onClick={() => speakField('groupMembers')}><IconMic size={16} />{fieldListening === 'groupMembers' ? t('stopSpeaking') : t('speakField')}</button>
                </div>
              </Field>
              {directory.length > 0 && <div className="preset-chips">
                {directory.slice(0, 8).map(c => <button type="button" key={c.id} onClick={() => setGroupMembersInput(prev => prev ? `${prev}, ${c.name}` : c.name)}>{c.name}</button>)}
              </div>}
              <button className="primary full" disabled={busy}>{t('createGroup')}</button>
            </form>
            {(() => {
              const existing = new Set(Object.values(state.groups).map(g => normalizeNameKey(g.name)));
              const missingPresets = COMMON_GROUP_NAMES.filter(n => !existing.has(normalizeNameKey(n)));
              return missingPresets.length > 0 ? <><p className="muted">{t('quickPresets')}</p><div className="preset-chips">{missingPresets.map(preset => <button type="button" key={preset} disabled={busy} onClick={() => setGroupName(preset)}>{preset}</button>)}</div></> : null;
            })()}
          </div>
        </div>}

        {screen === 'people' && (() => {
          const allPeople = computePeopleBalances(state, directory, actor, actorName, proxy.config.selfName);
          const filtered = allPeople.filter(({ member }) => {
            if (contactFilter !== 'all' && (member.kind ?? 'person') !== contactFilter) return false;
            if (contactSearch.trim() && !member.name.toLowerCase().includes(contactSearch.trim().toLowerCase())) return false;
            return true;
          });
          return <div className="groups-workspace">
            <div className="groups-main">
              <Heading>{t('contactsTab')}</Heading>
              <p className="muted">{t('peopleIntro')}</p>
              <div className="actions" style={{ marginBottom: 10 }}>
                <input type="search" placeholder={t('searchContacts')} value={contactSearch} onChange={e => setContactSearch(e.target.value)} />
                <button type="button" onClick={() => void handleImportContacts()}>{t('importContacts')}</button>
                <input ref={vcfInput} type="file" accept=".vcf,text/vcard" style={{ display: 'none' }} onChange={e => {
                  const file = e.target.files?.[0];
                  if (file) void act(async () => {
                    const parsed = parseVcfContacts(await file.text());
                    for (const c of parsed) await saveMemberToDirectory(c.name, { kind: c.kind });
                    setDirectory(await syncMembersFromState(state));
                  });
                }} />
              </div>
              <div className="filter-pills">
                {(['all', 'vendor', 'person'] as const).map(f => (
                  <button key={f} type="button" aria-pressed={contactFilter === f} onClick={() => setContactFilter(f)}>
                    {t(f === 'all' ? 'allFilter' : f === 'vendor' ? 'vendorsFilter' : 'peopleFilter')}
                  </button>
                ))}
              </div>
              {!filtered.length && <p className="empty">{t('noPeople')}</p>}
              {filtered.map(({ member, netBalance, inGroups, availableGroups }) => <div className="person-row" key={member.id}>
                <span className="avatar-circle" aria-hidden="true">{member.name.slice(0, 2).toUpperCase()}</span>
                <div className="person-meta">
                  <strong>{member.name}</strong>
                  <small>{inGroups.length ? inGroups.join(', ') : t('none')}</small>
                </div>
                <div className="person-balance">
                  <small>{netBalance > 0 ? t('owesYou') : netBalance < 0 ? t('youOwePerson') : t('settledUp')}</small>
                  <Money value={netBalance} signed />
                </div>
                {availableGroups.length > 0 && <div className="person-assign">
                  <select aria-label={t('addToGroup')} value={targetGroupByPerson[member.id] ?? availableGroups[0]!.id} onChange={e => setTargetGroupByPerson(prev => ({ ...prev, [member.id]: e.target.value }))}>
                    {availableGroups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
                  </select>
                  <button type="button" disabled={busy} onClick={() => void act(async () => {
                    const gid = targetGroupByPerson[member.id] ?? availableGroups[0]!.id;
                    const res = checked(await actions.prepare({ action: 'ADD_MEMBER', group: gid, params: { name: member.name } }));
                    if (res.status === 'preview') {
                      if (!window.confirm(t('commandConfirm', { response: res.response }))) { actions.cancel(); return; }
                      checked(await actions.confirm(res.preview!.token));
                    }
                    await reload();
                  })}>{t('addToGroup')}</button>
                </div>}
              </div>)}
            </div>
            <form className="groups-create" onSubmit={e => {
              e.preventDefault();
              void act(async () => {
                const saved = await saveMemberToDirectory(personName, { kind: 'person' });
                if (!saved.created) throw new UiError('duplicate-member');
                setDirectory(await syncMembersFromState(state));
                setPersonName('');
              });
            }}><Field label={t('personName')}><input required value={personName} onChange={e => setPersonName(e.target.value)} /></Field><button className="primary full" disabled={busy}>{t('addPerson')}</button></form>
          </div>;
        })()}

        {['ledger', 'debts', 'settle'].includes(screen) && group && <div className="ledger-workspace">
          <div className="ledger-command">
            <CommandPanel identity={actor} group={group} refresh={reload} {...(diagnosticReview ? { review: diagnosticReview } : {})} />
          </div>
          <div className="ledger-main">
            <div className="balance-strip">
              <div className="balance-row">
                <strong>{t('overallInGroup', { group: group.name })}</strong>
                <Money value={myBalanceInGroup} signed />
              </div>
            </div>
            <div className="segmented-tabs" role="tablist" aria-label={group.name}>
              <button type="button" role="tab" aria-selected={screen === 'ledger'} onClick={() => navigate('ledger')}>{t('ledgerTab')}</button>
              <button type="button" role="tab" aria-selected={screen === 'debts'} onClick={() => navigate('debts')}>{t('balancesTab')}</button>
              <button type="button" role="tab" aria-selected={screen === 'settle'} disabled={!simplifyDebts(currentBalances).length} onClick={() => { const first = simplifyDebts(currentBalances)[0]; if (first) { setTransfer(first); navigate('settle'); } }}>{t('settleTab')}</button>
            </div>

            {screen === 'ledger' && <>
              <section aria-label={t('balances')} className="balance-strip">{group.members.map(m => <div className="balance-row" data-testid="balance-row" key={m.id}><span>{m.name}</span><Money value={currentBalances[m.id]!} signed /></div>)}</section>
              <div className="actions"><button className="primary" disabled={!group.members.length || busy} onClick={() => { setForm(blankForm()); navigate('addExpense'); }}>{t('addExpense')}</button><button disabled={busy} onClick={() => void act(async () => { await execute({ type: 'Undo' }); })}>{t('undo')}</button></div>
              <nav className="group-nav">{(['debts', 'explain'] as const).map(next => <button key={next} disabled={next === 'explain' && !group.members.length} onClick={() => navigate(next)}>{t(next)}</button>)}<button onClick={() => void act(async () => { await reload(); })}>{t('refresh')}</button></nav>
              <ol className="ledger-tape">{ledger(state, groupId).map(entry => {
                const expense = entry.expenseId ? state.expenses[entry.expenseId]!.expense : undefined;
                return <li key={entry.eventId} className="ledger-entry"><div><span className="muted">{date(expense?.date ?? entry.at)}</span><strong>{expense?.title ?? t('payment')}</strong><span>{t(entry.type)}</span></div><Money value={expense?.total ?? entry.deltas[actor] ?? 0} /></li>;
              })}</ol>
              {!ledger(state, groupId).length && <p className="empty">{t('emptyLedger')}</p>}
              <section className="members"><h2>{t('members')}</h2>{!group.members.length && <p>{t('addMemberFirst')}</p>}<ul>{group.members.map(m => <li key={m.id}>{m.name}</li>)}</ul>
                {(() => {
                  const available = availableMembersForGroup(directory, group);
                  return available.length > 0 ? <form className="existing-member-form" onSubmit={e => { e.preventDefault(); if (!selectedExistingMember) return; void act(async () => { await execute({ type: 'AddMember', name: selectedExistingMember }); setSelectedExistingMember(''); }); }}>
                    <Field label={t('addExistingMember')}><select value={selectedExistingMember} onChange={e => setSelectedExistingMember(e.target.value)}>
                      <option value="">{t('chooseSavedPerson')}</option>
                      {available.map(m => <option key={m.id} value={m.name}>{m.name}</option>)}
                    </select></Field>
                    <button type="submit" disabled={busy || !selectedExistingMember}>{t('addToGroup')}</button>
                  </form> : directory.length > 0 ? <p className="muted">{t('allPeopleInGroup')}</p> : null;
                })()}
                <form onSubmit={e => {
                  e.preventDefault(); void act(async () => {
                    const key = normalizeNameKey(memberName);
                    if (group.members.some(m => normalizeNameKey(m.name) === key)) throw new UiError('duplicate-member');
                    await saveMemberToDirectory(memberName);
                    await execute({ type: 'AddMember', name: memberName });
                    setMemberName('');
                  });
                }}>
                  <Field label={t('memberName')}><input required value={memberName} onChange={e => setMemberName(e.target.value)} /></Field><button disabled={busy}>{t('addMember')}</button>
                </form>
              </section>
            </>}

            {screen === 'debts' && <><Heading>{t('debts')}</Heading><p className="muted">{t('heuristic')}</p>
              {!simplifyDebts(currentBalances).length && <p className="empty">{t('noDebts')}</p>}
              {simplifyDebts(currentBalances).map(p => <div className="debt-row" key={`${p.from}:${p.to}`}><div><span>{t('transfer', { from: group.members.find(m => m.id === p.from)!.name, to: group.members.find(m => m.id === p.to)!.name })}</span><Money value={p.amount} /></div><button aria-label={t('settleTransfer', { from: group.members.find(m => m.id === p.from)!.name, to: group.members.find(m => m.id === p.to)!.name })} onClick={() => { setTransfer(p); navigate('settle'); }}>{t('settle')}</button></div>)}
            </>}

            {screen === 'settle' && transfer && <><Heading>{t('settle')}</Heading><Settlement transfer={transfer} group={group} busy={busy} paid={() => void act(async () => { await execute({ type: 'MarkPaid', ...transfer }); navigate('ledger'); })} /></>}
          </div>
        </div>}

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
            <div className="slip-actions"><button onClick={() => navigate('addExpense')}>{t('edit')}</button><button className="primary" disabled={busy} onClick={save}>{t('save')}</button></div>
          </section>
        </>}

        {screen === 'explain' && group && group.members.length > 0 && <><Heading>{t('explain')}</Heading><p>{t('explanation', { name: actorName })}</p><div className="explain-total"><Money value={explain(state, groupId, actor).balance} signed /></div>
          {!explain(state, groupId, actor).entries.length && <p>{t('noExplanation')}</p>}
          {explain(state, groupId, actor).entries.map(entry => <div className="ruled-row" key={entry.eventId}><span>{entry.expenseId ? state.expenses[entry.expenseId]!.expense.title : t('payment')}<small>{t(entry.type)}</small></span><Money value={entry.amount} signed /></div>)}
        </>}

        {screen === 'personal' && (() => {
          const summary = computePersonalSummary(state, actor, actorName, proxy.config.selfName);
          const peopleBalances = computePeopleBalances(state, directory, actor, actorName, proxy.config.selfName);
          return <div className="personal-workspace">
            <div className="personal-main">
              <Heading>{t('personal')}</Heading><p className="muted">{t('personalOwner', { name: actorName })}</p>
              <div className="metric-grid">
                <div className="metric-card">
                  <div className="metric-head"><span className="metric-badge"><IconWallet /></span><span>{t('personalSpend')}</span></div>
                  <Money value={summary.totalMySpending} />
                </div>
                <div className="metric-card">
                  <div className="metric-head"><span className="metric-badge amber"><IconStore /></span><span>{t('vendorTabsDue')}</span></div>
                  <Money value={summary.netGroupBalance} signed />
                </div>
              </div>
              <section className="balance-strip personal-summary" aria-label={t('overallGroupBalance')}>
                <div className="balance-row"><strong>{t('overallGroupBalance')}</strong><Money value={summary.netGroupBalance} signed /></div>
                {summary.totalOwedToYou > 0 && <div className="balance-row"><span>{t('totalYouGet')}</span><Money value={summary.totalOwedToYou} signed /></div>}
                {summary.totalYouOwe < 0 && <div className="balance-row"><span>{t('totalYouOwe')}</span><Money value={summary.totalYouOwe} signed /></div>}
                <div className="balance-row"><span>{t('groupShareTotal')}</span><Money value={summary.totalMyGroupShare} /></div>
                <div className="balance-row"><span>{t('personalExpensesTotal')}</span><Money value={summary.personalTotal} /></div>
              </section>
              <h2>{t('whoIOweHeading')}</h2>
              {!peopleBalances.length && <p className="empty">{t('noIndividualBalances')}</p>}
              {peopleBalances.length > 0 && <div className="group-list">{peopleBalances.map(({ member, netBalance }) => <div className="person-row" key={member.id}>
                <span className="avatar-circle" aria-hidden="true">{member.name.slice(0, 2).toUpperCase()}</span>
                <div className="person-meta"><strong>{member.name}</strong><small>{netBalance > 0 ? t('owesYou') : netBalance < 0 ? t('youOwePerson') : t('settledUp')}</small></div>
                <Money value={netBalance} signed />
              </div>)}</div>}
              <h2>{t('groupBalancesHeading')}</h2>
              {!summary.groups.length && <p className="empty">{t('noGroupBalances')}</p>}
              {summary.groups.length > 0 && <div className="group-list">{summary.groups.map(g => <button className="group-row" key={g.groupId} onClick={() => void act(async () => { checked(await actions.prepare(action('SWITCH_GROUP', { group: g.groupId }))); })}>
                <strong>{g.groupName}</strong><Money value={g.balance} signed />
              </button>)}</div>}
              <h2>{t('personalEntriesHeading')}</h2>
              {!summary.entries.length && <p className="empty">{t('noPersonal')}</p>}
              {summary.entries.map(p => <div className="ruled-row" key={p.eventId}><span>{p.title}<small>{date(p.at)}</small></span><Money value={p.amount} /></div>)}
            </div>
            <form className="groups-create" onSubmit={e => { e.preventDefault(); void act(async () => { await execute({ type: 'LogPersonal', title: personalTitle, amount: parseRupees(personalAmount) }, false); setPersonalTitle(''); setPersonalAmount(''); }); }}>
              <Field label={t('title')}><input required value={personalTitle} onChange={e => setPersonalTitle(e.target.value)} /></Field><Field label={t('amount')}><input required inputMode="decimal" value={personalAmount} onChange={e => setPersonalAmount(e.target.value)} /></Field><button className="primary full" disabled={busy}>{t('logPersonal')}</button>
            </form>
          </div>;
        })()}

        {screen === 'backup' && <div className="md3-card"><Heading>{t('backup')}</Heading><p>{t('importWarning')}</p><button disabled={busy} onClick={() => void act(exportBackup)}>{t('export')}</button>
          <div className="backup-import"><Field label={t('importFile')}><input type="file" accept=".json,application/json" onChange={e => { const file = e.target.files?.[0]; if (file) void act(async () => { setImportData(await file.text()); setImportName(file.name); setConfirmed(false); }); }} /></Field>
            {importData && <><p>{t('fileReady', { name: importName })}</p><button disabled={busy} onClick={() => void act(exportBackup)}>{t('exportOffer')}</button><label className="check"><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} />{t('confirmReplace')}</label>
              <button className="primary full" disabled={!confirmed || busy} onClick={() => void act(async () => { const preview = await actions.prepare(action('IMPORT_BACKUP', { json: importData })); if (preview.status !== 'preview') throw new UiError('invalid-import'); const result = await actions.confirm(preview.preview!.token); if (result.status !== 'completed') throw new UiError(result.status === 'stale' ? 'stale-version' : 'invalid-import'); await reload(); setPending(undefined); setConfirmed(false); setImportData(''); setNotice(t('imported')); })}>{t('replace')}</button></>}
          </div>
        </div>}
      </>}
    </main>

    {screen !== 'settings' && <button type="button" className={`voice-fab ${voiceOpen ? 'listening' : ''}`} onClick={() => {
      if (!group && Object.values(state.groups)[0]) void openGroup(Object.values(state.groups)[0]!.id);
      setVoiceOpen(v => !v);
      document.querySelector<HTMLElement>('.command-panel')?.scrollIntoView({ behavior: 'smooth' });
    }}>
      {voiceOpen ? <><span className="pulse-dot" aria-hidden="true" /><IconStop />{t('stopSpeaking')}</> : <><IconMic />{t('speakExpense')}</>}
    </button>}

    <nav className="md3-bottom-nav" aria-label={t('app')}>
      <button type="button" aria-current={screen === 'personal' ? 'page' : undefined} onClick={() => navigate('personal')}>
        <span className="nav-pill"><IconPersonal filled={screen === 'personal'} /></span><span>{t('personal')}</span>
      </button>
      <button type="button" aria-current={['groups', 'ledger', 'debts', 'settle', 'explain', 'addExpense'].includes(screen) ? 'page' : undefined} onClick={() => navigate('groups')}>
        <span className="nav-pill"><IconGroups filled={['groups', 'ledger', 'debts', 'settle', 'explain', 'addExpense'].includes(screen)} /></span><span>{t('groups')}</span>
      </button>
      <button type="button" aria-current={screen === 'backup' || screen === 'confirm' ? 'page' : undefined} onClick={() => navigate(pending ? 'confirm' : 'backup')}>
        <span className="nav-pill"><IconReceipt filled={screen === 'backup' || screen === 'confirm'} /></span><span>{t('receiptTab')}</span>
      </button>
      <button type="button" aria-current={screen === 'people' ? 'page' : undefined} onClick={() => navigate('people')}>
        <span className="nav-pill"><IconContacts filled={screen === 'people'} /></span><span>{t('contactsTab')}</span>
      </button>
    </nav>

    <footer><p>{t('storageTitle')}: {t(`storage.${persistent}` as MessageKey)}</p><span>{t('currency')}</span></footer>
  </div>;
}
