import { commandSchema, DomainError, expenseInputSchema, type Command, type Rejection } from './schemas.js';
import { calculateExpense, safe, type CalculatedExpense } from './money.js';
import { validateEventLog, type ImportOptions, type ImportResult } from './event-log.js';

export type Member = { id: string; name: string; nicknames: string[] };
export type Expense = CalculatedExpense & { id: string };
export type Group = { id: string; name: string; members: Member[] };
export type Draft = { expense: Expense; history: Expense[] };
type Payload =
  | { type: 'GroupCreated'; group: Group }
  | { type: 'MemberAdded'; member: Member }
  | { type: 'NicknameAdded'; memberId: string; nickname: string }
  | { type: 'ExpenseCommitted'; expense: Expense }
  | { type: 'ExpenseReversed'; expenseId: string }
  | { type: 'DraftOpened'; expense: Expense }
  | { type: 'DraftUpdated'; expense: Expense }
  | { type: 'DraftUndone' }
  | { type: 'DraftClosed' }
  | { type: 'PaymentRecorded'; from: string; to: string; amount: number }
  | { type: 'PersonalLogged'; title: string; amount: number };
type AdditionalPayload = { type: 'GroupRenamed'; name: string } |
  { type: 'MemberRenamed'; memberId: string; name: string } |
  { type: 'PaymentReversed'; paymentEventId: string };
export type Event = (Payload | AdditionalPayload) & {
  id: string; at: string; groupId: string | null; actor: string;
  source: Command['source']; idempotencyKey: string;
  batchIndex?: number | undefined;
  workflow?: true | undefined;
};
export type LedgerEntry = {
  eventId: string; at: string; groupId: string; type: 'expense' | 'reversal' | 'payment';
  expenseId?: string; deltas: Record<string, number>;
  paymentEventId?: string;
};
export type State = {
  groups: Record<string, Group>;
  expenses: Record<string, { groupId: string; expense: Expense; reversed: boolean }>;
  drafts: Record<string, Draft>;
  ledger: LedgerEntry[];
  personal: { eventId: string; actor: string; title: string; amount: number; at: string }[];
};
export const initialState = (): State => ({ groups: {}, expenses: {}, drafts: {}, ledger: [], personal: [] });

/** No I/O; always returns a new state. The log, including reversals, is retained. */
export function evolve(state: State, event: Event): State {
  const next = structuredClone(state);
  const groupId = event.groupId!;
  const entry = (type: LedgerEntry['type'], deltas: Record<string, number>, expenseId?: string) => {
    next.ledger.push({ eventId: event.id, at: event.at, groupId, type, deltas,
      ...(expenseId === undefined ? {} : { expenseId }) });
  };
  switch (event.type) {
    case 'GroupRenamed': next.groups[groupId]!.name = event.name; break;
    case 'MemberRenamed': next.groups[groupId]!.members.find(m => m.id === event.memberId)!.name = event.name; break;
    case 'PaymentReversed': {
      const original = settlementHistory(next, groupId).find(p => p.id === event.paymentEventId && !p.reversed);
      if (!original) throw new Error('Invalid replay: payment reversal');
      entry('reversal', { [original.from]: -original.amount, [original.to]: original.amount });
      next.ledger[next.ledger.length - 1]!.paymentEventId = event.paymentEventId;
      break;
    }
    case 'GroupCreated': next.groups[event.group.id] = structuredClone(event.group); break;
    case 'MemberAdded': next.groups[groupId]!.members.push(structuredClone(event.member)); break;
    case 'NicknameAdded': next.groups[groupId]!.members.find(m => m.id === event.memberId)!.nicknames.push(event.nickname); break;
    case 'ExpenseCommitted':
      next.expenses[event.expense.id] = { groupId, expense: structuredClone(event.expense), reversed: false };
      entry('expense', { ...event.expense.deltas }, event.expense.id);
      break;
    case 'ExpenseReversed': {
      const record = next.expenses[event.expenseId]!;
      if (record.reversed) throw new Error('Invalid replay: expense already reversed');
      record.reversed = true;
      entry('reversal', Object.fromEntries(Object.entries(record.expense.deltas).map(([id, n]) => [id, n === 0 ? 0 : -n])), event.expenseId);
      break;
    }
    case 'DraftOpened': next.drafts[groupId] = { expense: structuredClone(event.expense), history: [] }; break;
    case 'DraftUpdated': {
      const draft = next.drafts[groupId]!;
      draft.history.push(draft.expense);
      draft.expense = structuredClone(event.expense);
      break;
    }
    case 'DraftUndone': {
      const draft = next.drafts[groupId]!;
      const previous = draft.history.pop();
      if (previous) draft.expense = previous;
      else delete next.drafts[groupId];
      break;
    }
    case 'DraftClosed': delete next.drafts[groupId]; break;
    case 'PaymentRecorded': entry('payment', { [event.from]: event.amount, [event.to]: -event.amount }); break;
    case 'PersonalLogged': next.personal.push({ eventId: event.id, actor: event.actor, title: event.title, amount: event.amount, at: event.at }); break;
  }
  return next;
}
export function replay(events: readonly Event[]): State { return events.reduce(evolve, initialState()); }
export function settlementHistory(state: State, groupId: string) {
  return state.ledger.filter(e => e.groupId === groupId && e.type === 'payment').map(e => {
    const from = Object.entries(e.deltas).find(([, n]) => n > 0)!, to = Object.entries(e.deltas).find(([, n]) => n < 0)!;
    return { id: e.eventId, from: from[0], to: to[0], amount: from[1], at: e.at,
      reversed: state.ledger.some(r => r.groupId === groupId && r.paymentEventId === e.eventId) };
  });
}

export function balances(state: State, groupId: string): Record<string, number> {
  const group = state.groups[groupId];
  if (!Object.hasOwn(state.groups, groupId)) throw new DomainError('unknown-group');
  const result = Object.fromEntries(group!.members.map(m => [m.id, 0]));
  for (const entry of ledger(state, groupId)) {
    for (const [id, amount] of Object.entries(entry.deltas)) result[id] = safe(BigInt(result[id] ?? 0) + BigInt(amount));
  }
  return result;
}
export function ledger(state: State, groupId: string): LedgerEntry[] {
  return structuredClone(state.ledger.filter(e => e.groupId === groupId));
}
export function explain(state: State, groupId: string, memberId: string) {
  if (!Object.hasOwn(state.groups, groupId) || !state.groups[groupId]!.members.some(m => m.id === memberId)) throw new DomainError('unknown-member');
  return { balance: balances(state, groupId)[memberId]!,
    entries: ledger(state, groupId).filter(e => (e.deltas[memberId] ?? 0) !== 0)
      .map(e => ({ ...e, amount: e.deltas[memberId]! })) };
}

function groupFor(state: State, command: Command): Group {
  let groupId = 'groupId' in command ? command.groupId : undefined;
  if (!groupId && 'expenseId' in command) {
    groupId = state.expenses[command.expenseId]?.groupId ?? Object.entries(state.drafts)
      .find(([, d]) => d.expense.id === command.expenseId)?.[0];
  }
  if (!groupId) {
    const candidates = Object.values(state.groups).filter(g => g.members.some(m => m.id === command.actor));
    if (candidates.length === 1) groupId = candidates[0]!.id;
    else if (Object.keys(state.groups).length === 1) groupId = Object.keys(state.groups)[0];
  }
  if (!groupId || !Object.hasOwn(state.groups, groupId)) throw new DomainError('unknown-group');
  return state.groups[groupId]!;
}
export function resolveMember(group: Group, reference: string, actor: string): string {
  if (reference.toLowerCase() === 'me') reference = actor;
  const exact = group.members.find(m => m.id === reference);
  if (exact) return exact.id;
  const normalized = reference.toLocaleLowerCase('en');
  const matches = group.members.filter(m => [m.name, ...m.nicknames]
    .some(n => n.toLocaleLowerCase('en') === normalized));
  if (matches.length > 1) throw new DomainError('ambiguous-member', { nickname: reference,
    options: matches.map(m => ({ id: m.id, name: m.name })) });
  if (matches.length === 0) throw new DomainError('unknown-member', { name: reference });
  return matches[0]!.id;
}
function expenseFor(group: Group, input: unknown, actor: string, id: string): Expense {
  const parsed = expenseInputSchema.safeParse(input);
  if (!parsed.success) throw new DomainError('invalid-command', parsed.error.issues);
  const expense = parsed.data;
  const resolve = (r: string) => resolveMember(group, r, actor);
  const values: Record<string, number> | undefined = expense.values && {};
  for (const [reference, amount] of Object.entries(expense.values ?? {})) {
    const member = resolve(reference);
    if (values![member] !== undefined) throw new DomainError('invalid-split');
    values![member] = amount;
  }
  return { id, ...calculateExpense({ ...expense,
    sharedBy: expense.sharedBy.map(resolve), excluded: expense.excluded.map(resolve),
    payers: expense.payers.map(p => ({ ...p, member: resolve(p.member) })),
    ...(values ? { values } : {}),
    ...(expense.items ? { items: expense.items.map(p => ({ ...p, member: resolve(p.member) })) } : {}),
  }, group.members.map(m => m.id)) };
}
function inputOf(expense: Expense) {
  const { id: _id, shares: _shares, deltas: _deltas, ...input } = expense;
  return input;
}

export type Runtime = { now: () => string; id: (key: string) => string };
export type Result = { ok: true; events: Event[] } | Rejection;
/** Dependency injection makes clock/IDs deterministic; no Date or random calls. */
export function createCommandHandler(runtime: Runtime) {
  return function handle(state: State, raw: unknown): Result {
    const parsed = commandSchema.safeParse(raw);
    if (!parsed.success) return { ok: false, code: 'invalid-command', details: parsed.error.issues };
    const command = parsed.data;
    try {
      if (command.type === 'Workflow') {
        if (command.source !== 'ui') throw new DomainError('ui-only');
        const at = runtime.now(), events: Event[] = [];
        let current = state;
        for (const [index, child] of command.commands.entries()) {
          if (child.source !== 'ui' || child.idempotencyKey !== `${command.idempotencyKey}:part:${index}` ||
            !['CreateGroup','AddMember','RenameGroup','RenameMember','CreateExpense','EditExpense','DeleteExpense','MarkPaid','ReversePayment','EditPayment','LogPersonal'].includes(child.type)) throw new DomainError('invalid-command');
          const result = handle(current, child);
          if (!result.ok) return result;
          const part = result.events.map(e => ({ ...e, at, idempotencyKey: command.idempotencyKey, batchIndex: index, workflow: true as const }));
          current = part.reduce(evolve, current); events.push(...part);
        }
        return { ok: true, events };
      }
      if (command.type === 'Batch') {
        const at = runtime.now();
        let current = state;
        const events: Event[] = [];
        for (const [index, child] of command.commands.entries()) {
          if (!['CreateExpense', 'EditExpense', 'DeleteExpense', 'MarkPaid', 'ReversePayment', 'EditPayment', 'AddMember'].includes(child.type) ||
            child.actor !== command.actor || child.source !== command.source || child.idempotencyKey !== `${command.idempotencyKey}:part:${index}`) {
            throw new DomainError('invalid-command');
          }
          const result = handle(current, child);
          if (!result.ok) return result;
          if (result.events.some(e => e.groupId !== command.groupId)) throw new DomainError('unknown-group');
          const part = result.events.map(e => ({ ...e, at, idempotencyKey: command.idempotencyKey, batchIndex: index }));
          current = part.reduce(evolve, current); events.push(...part);
        }
        return { ok: true, events };
      }
      let groupId: string | null = null;
      const payloads: (Payload | AdditionalPayload)[] = [];
      if (command.type === 'CreateGroup') {
        groupId = runtime.id(`${command.idempotencyKey}:group`);
        payloads.push({ type: 'GroupCreated', group: { id: groupId, name: command.name, members: [] } });
      } else if (command.type === 'LogPersonal') {
        payloads.push({ type: 'PersonalLogged', title: command.title, amount: command.amount });
      } else if (command.type === 'AddNickname') {
        const group = Object.values(state.groups).find(g => g.members.some(m => m.id === command.memberId));
        if (!group) throw new DomainError('unknown-member', { name: command.memberId });
        groupId = group.id;
        payloads.push({ type: 'NicknameAdded', memberId: command.memberId, nickname: command.nickname });
      } else {
        const group = groupFor(state, command);
        groupId = group.id;
        const draft = state.drafts[groupId];
        switch (command.type) {
          case 'RenameGroup': payloads.push({ type: 'GroupRenamed', name: command.name }); break;
          case 'RenameMember': {
            if (!group.members.some(m => m.id === command.memberId)) throw new DomainError('unknown-member');
            payloads.push({ type: 'MemberRenamed', memberId: command.memberId, name: command.name }); break;
          }
          case 'ReversePayment':
          case 'EditPayment': {
            if (command.source !== 'ui') throw new DomainError('ui-only');
            const payment = settlementHistory(state, groupId).find(p => p.id === command.paymentEventId && !p.reversed);
            if (!payment) throw new DomainError('unknown-payment');
            payloads.push({ type: 'PaymentReversed', paymentEventId: payment.id });
            if (command.type === 'EditPayment') {
              const from = resolveMember(group, command.from, command.actor), to = resolveMember(group, command.to, command.actor);
              if (from === to) throw new DomainError('invalid-split');
              payloads.push({ type: 'PaymentRecorded', from, to, amount: command.amount });
            }
            break;
          }
          case 'AddMember': payloads.push({ type: 'MemberAdded', member: { id: runtime.id(`${command.idempotencyKey}:member`), name: command.name, nicknames: [] } }); break;
          case 'CreateExpense': {
            if (draft) throw new DomainError('draft-open');
            const { type: _type, source: _source, actor: _actor, idempotencyKey: _key, groupId: _group, ...input } = command;
            const expense = expenseFor(group, input, command.actor, runtime.id(`${command.idempotencyKey}:expense`));
            payloads.push({ type: command.source === 'ui' ? 'ExpenseCommitted' : 'DraftOpened', expense });
            break;
          }
          case 'EditExpense': {
            const current = draft?.expense.id === command.expenseId ? draft.expense : state.expenses[command.expenseId]?.expense;
            const stored = state.expenses[command.expenseId];
            if (!current || (stored && (stored.reversed || stored.groupId !== groupId))) throw new DomainError('unknown-expense');
            if (draft?.expense.id === command.expenseId) {
              payloads.push({ type: 'DraftUpdated', expense: expenseFor(group, { ...inputOf(current), ...command.changes }, command.actor, current.id) });
            } else {
              if (command.source !== 'ui') throw new DomainError('ui-only');
              const expense = expenseFor(group, { ...inputOf(current), ...command.changes }, command.actor, runtime.id(`${command.idempotencyKey}:expense`));
              payloads.push({ type: 'ExpenseReversed', expenseId: current.id }, { type: 'ExpenseCommitted', expense });
            }
            break;
          }
          case 'DeleteExpense': {
            if (command.source !== 'ui') throw new DomainError('ui-only');
            const current = state.expenses[command.expenseId];
            if (!current || current.groupId !== groupId || current.reversed) throw new DomainError('unknown-expense');
            payloads.push({ type: 'ExpenseReversed', expenseId: command.expenseId });
            break;
          }
          case 'CommitDraft': {
            if (command.source !== 'ui') throw new DomainError('ui-only');
            if (!draft) throw new DomainError('no-draft');
            // Recompute against current membership instead of trusting a stored preview.
            const expense = expenseFor(group, inputOf(draft.expense), command.actor, draft.expense.id);
            payloads.push({ type: 'ExpenseCommitted', expense }, { type: 'DraftClosed' });
            break;
          }
          case 'Undo': {
            if (draft) payloads.push({ type: 'DraftUndone' });
            else {
              if (command.source !== 'ui') throw new DomainError('ui-only');
              const last = [...state.ledger].reverse().find(e => e.groupId === groupId && e.type === 'expense' && !state.expenses[e.expenseId!]!.reversed);
              if (!last) throw new DomainError('nothing-to-undo');
              payloads.push({ type: 'ExpenseReversed', expenseId: last.expenseId! });
            }
            break;
          }
          case 'MarkPaid': {
            if (command.source !== 'ui') throw new DomainError('ui-only');
            const from = resolveMember(group, command.from, command.actor), to = resolveMember(group, command.to, command.actor);
            if (from === to) throw new DomainError('invalid-split');
            payloads.push({ type: 'PaymentRecorded', from, to, amount: command.amount });
            break;
          }
        }
      }
      const at = runtime.now();
      const events: Event[] = payloads.map((payload, index) => ({ ...payload, id: runtime.id(`${command.idempotencyKey}:event:${index}`), at, groupId,
        actor: command.actor, source: command.source, idempotencyKey: command.idempotencyKey }));
      // A locally valid expense must also keep accumulated balances representable.
      if (groupId) balances(events.reduce(evolve, state), groupId);
      return { ok: true, events };
    } catch (error) {
      if (error instanceof DomainError) return { ok: false, code: error.code, details: error.details };
      throw error;
    }
  };
}

export type Handler = ReturnType<typeof createCommandHandler>;
export type WriteOptions = { expectedVersion: number; expectedGroupLog?: string; expectedLog?: string };
type MaybePromise<T> = T | Promise<T>;
export interface EventStore {
  read(): MaybePromise<readonly Event[]>;
  execute(command: unknown, options?: WriteOptions): MaybePromise<Result>;
  version(groupId: string): MaybePromise<number>;
  exportJson(): MaybePromise<string>;
  importJson(json: string, options: ImportOptions): MaybePromise<ImportResult>;
}
/** One group version increment per successful command, including multi-event batches. */
export function logVersion(events: readonly Event[], groupId: string): number {
  return new Set(events.filter(e => e.groupId === groupId).map(e => e.idempotencyKey)).size;
}
export function checkWriteVersion(state: State, command: Command, options: WriteOptions | undefined,
  version: (groupId: string) => number, required = false, events?: readonly Event[]): Rejection | undefined {
  if (options && (!Number.isSafeInteger(options.expectedVersion) || options.expectedVersion < 0)) {
    return { ok: false, code: 'invalid-version' };
  }
  if (command.type === 'Workflow') return options?.expectedLog === JSON.stringify(events) ? undefined : { ok: false, code: 'stale-version' };
  if (command.type === 'LogPersonal') return;
  if (command.type === 'CreateGroup') {
    return options && options.expectedVersion !== 0 ? { ok: false, code: 'stale-version', details: { actualVersion: 0 } } : undefined;
  }
  let groupId: string | undefined;
  if (command.type === 'AddNickname') groupId = Object.values(state.groups).find(g => g.members.some(m => m.id === command.memberId))?.id;
  else {
    try { groupId = groupFor(state, command).id; }
    catch (error) { if (!(error instanceof DomainError)) throw error; }
  }
  if (!groupId) return; // Let the handler return its existing context rejection.
  if (!options) return required ? { ok: false, code: 'version-required' } : undefined;
  const actualVersion = version(groupId);
  if (actualVersion !== options.expectedVersion) return { ok: false, code: 'stale-version', details: { groupId, actualVersion } };
  if (options.expectedGroupLog !== undefined && options.expectedGroupLog !== JSON.stringify(events?.filter(e => e.groupId === groupId))) return { ok: false, code: 'stale-version', details: { groupId, actualVersion } };
}
/** Synchronous atomic batches; dedupe is global per command key, including after replay. */
export class InMemoryEventStore implements EventStore {
  private events: Event[];
  constructor(private handle: Handler, seed: readonly Event[] = []) { this.events = structuredClone([...seed]); }
  read(): readonly Event[] { return structuredClone(this.events); }
  version(groupId: string): number { return logVersion(this.events, groupId); }
  exportJson(): string { return JSON.stringify(this.events); }
  importJson(json: string, options: ImportOptions): ImportResult {
    if (!options.confirmReplace) return { ok: false, code: 'confirmation-required' };
    if (options.expectedLog !== undefined && options.expectedLog !== this.exportJson()) return { ok: false, code: 'stale-import' };
    try {
      const { events } = validateEventLog(json);
      this.events = structuredClone(events);
      return { ok: true, eventCount: events.length };
    } catch { return { ok: false, code: 'invalid-import' }; }
  }
  execute(raw: unknown, options?: WriteOptions): Result {
    const parsed = commandSchema.safeParse(raw);
    if (!parsed.success) return { ok: false, code: 'invalid-command', details: parsed.error.issues };
    const existing = this.events.filter(e => e.idempotencyKey === parsed.data.idempotencyKey);
    if (existing.length) return { ok: true, events: structuredClone(existing) };
    const state = replay(this.events);
    const rejection = checkWriteVersion(state, parsed.data, options, id => this.version(id), false, this.events);
    if (rejection) return rejection;
    const result = this.handle(state, parsed.data);
    if (result.ok) this.events.push(...structuredClone(result.events));
    return result;
  }
}

export function deterministicRuntime(at = '2026-11-27T00:00:00.000Z', prefix = 'id'): Runtime {
  return { now: () => at, id: key => `${prefix}:${key}` };
}
