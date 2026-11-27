import { z } from 'zod';
import { amountSchema, expenseFields, idSchema, commandSchema } from './schemas.js';
import { balances, createCommandHandler, evolve, initialState, type Event, type Expense, type State } from './domain.js';

// Imported identifiers become object keys in projections; reject prototype keys.
const eventId = idSchema.refine(id => !['__proto__', 'constructor', 'prototype'].includes(id));
const member = z.strictObject({ id: eventId, name: idSchema, nicknames: z.array(idSchema) });
const signedAmount = z.number().int().min(Number.MIN_SAFE_INTEGER).max(Number.MAX_SAFE_INTEGER);
export const expenseEventSchema = z.strictObject({
  ...expenseFields, id: eventId,
  shares: z.record(eventId, amountSchema), deltas: z.record(eventId, signedAmount),
});
const meta = {
  id: eventId, at: z.iso.datetime({ offset: true }), groupId: eventId.nullable(),
  actor: idSchema, source: z.enum(['ui', 'voice', 'ai']), idempotencyKey: idSchema,
};
export const eventSchema = z.discriminatedUnion('type', [
  z.strictObject({ ...meta, type: z.literal('GroupCreated'), group: z.strictObject({ id: eventId, name: idSchema, members: z.array(member) }) }),
  z.strictObject({ ...meta, type: z.literal('MemberAdded'), member }),
  z.strictObject({ ...meta, type: z.literal('NicknameAdded'), memberId: eventId, nickname: idSchema }),
  z.strictObject({ ...meta, type: z.literal('ExpenseCommitted'), expense: expenseEventSchema }),
  z.strictObject({ ...meta, type: z.literal('ExpenseReversed'), expenseId: eventId }),
  z.strictObject({ ...meta, type: z.literal('DraftOpened'), expense: expenseEventSchema }),
  z.strictObject({ ...meta, type: z.literal('DraftUpdated'), expense: expenseEventSchema }),
  z.strictObject({ ...meta, type: z.literal('DraftUndone') }),
  z.strictObject({ ...meta, type: z.literal('DraftClosed') }),
  z.strictObject({ ...meta, type: z.literal('PaymentRecorded'), from: eventId, to: eventId, amount: amountSchema.refine(n => n > 0) }),
  z.strictObject({ ...meta, type: z.literal('PersonalLogged'), title: idSchema, amount: amountSchema }),
]);
export const eventLogSchema = z.array(eventSchema);

function expenseInput(expense: Expense) {
  const { id: _id, shares: _shares, deltas: _deltas, ...input } = expense;
  return input;
}
/** Reconstruct commands to verify event transitions and engine arithmetic on import. */
function commandFor(batch: Event[]) {
  const first = batch[0]!;
  const context = { source: first.source, actor: first.actor, idempotencyKey: first.idempotencyKey };
  const groupId = first.groupId;
  switch (first.type) {
    case 'GroupCreated': return { ...context, type: 'CreateGroup', name: first.group.name };
    case 'MemberAdded': return { ...context, type: 'AddMember', groupId, name: first.member.name };
    case 'NicknameAdded': return { ...context, type: 'AddNickname', memberId: first.memberId, nickname: first.nickname };
    case 'ExpenseCommitted': return batch[1]?.type === 'DraftClosed'
      ? { ...context, type: 'CommitDraft', groupId }
      : { ...context, type: 'CreateExpense', groupId, ...expenseInput(first.expense) };
    case 'ExpenseReversed': return batch[1]?.type === 'ExpenseCommitted'
      ? { ...context, type: 'EditExpense', groupId, expenseId: first.expenseId, changes: expenseInput(batch[1].expense) }
      : { ...context, type: 'DeleteExpense', groupId, expenseId: first.expenseId };
    case 'DraftOpened': return { ...context, type: 'CreateExpense', groupId, ...expenseInput(first.expense) };
    case 'DraftUpdated': return { ...context, type: 'EditExpense', groupId, expenseId: first.expense.id, changes: expenseInput(first.expense) };
    case 'DraftUndone': return { ...context, type: 'Undo', groupId };
    case 'DraftClosed': throw new Error('Standalone draft closure');
    case 'PaymentRecorded': return { ...context, type: 'MarkPaid', groupId, from: first.from, to: first.to, amount: first.amount };
    case 'PersonalLogged': return { ...context, type: 'LogPersonal', title: first.title, amount: first.amount };
  }
}
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value !== null && typeof value === 'object') return `{${Object.entries(value)
    .filter(([, v]) => v !== undefined).sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(',')}}`;
  return JSON.stringify(value);
}
export type ValidatedLog = { events: Event[]; state: State; versions: Map<string, number>; batches: Event[][] };
export function validateEventLog(json: string): ValidatedLog {
  const events: Event[] = eventLogSchema.parse(JSON.parse(json));
  const ids = new Set<string>(), keys = new Set<string>();
  const versions = new Map<string, number>();
  const batches: Event[][] = [];
  let state = initialState();
  for (let i = 0; i < events.length;) {
    const first = events[i]!;
    if (keys.has(first.idempotencyKey)) throw new Error('Noncontiguous command key');
    keys.add(first.idempotencyKey);
    const batch: Event[] = [];
    do { batch.push(events[i++]!); } while (events[i]?.idempotencyKey === first.idempotencyKey);
    for (const event of batch) {
      if (ids.has(event.id)) throw new Error('Duplicate event ID');
      ids.add(event.id);
      if (event.actor !== first.actor || event.source !== first.source || event.at !== first.at || event.groupId !== first.groupId) {
        throw new Error('Inconsistent command batch');
      }
    }
    if (first.type === 'GroupCreated' && Object.hasOwn(state.groups, first.group.id)) throw new Error('Duplicate group');
    if (first.type === 'MemberAdded' && Object.values(state.groups).some(g => g.members.some(m => m.id === first.member.id))) throw new Error('Duplicate member');
    for (const event of batch) {
      if (event.type === 'DraftOpened' || event.type === 'ExpenseCommitted') {
        if (Object.hasOwn(state.expenses, event.expense.id)) throw new Error('Duplicate expense');
        const draft = Object.values(state.drafts).find(d => d.expense.id === event.expense.id);
        if (draft && !(event.type === 'ExpenseCommitted' && first.groupId && state.drafts[first.groupId] === draft && batch[1]?.type === 'DraftClosed')) {
          throw new Error('Duplicate draft');
        }
      }
    }
    const handler = createCommandHandler({ now: () => first.at, id: key => {
      if (key.endsWith(':group') && first.type === 'GroupCreated') return first.group.id;
      if (key.endsWith(':member') && first.type === 'MemberAdded') return first.member.id;
      if (key.endsWith(':expense')) {
        const expense = batch.find(e => e.type === 'ExpenseCommitted' || e.type === 'DraftOpened');
        if (expense && 'expense' in expense) return expense.expense.id;
      }
      const index = Number(key.slice(key.lastIndexOf(':') + 1));
      if (!key.startsWith(`${first.idempotencyKey}:event:`) || !batch[index]) throw new Error('Unexpected generated ID');
      return batch[index]!.id;
    } });
    const command = commandSchema.parse(commandFor(batch));
    const result = handler(state, command);
    if (!result.ok || canonical(result.events) !== canonical(batch)) throw new Error('Invalid event transition or calculation');
    state = batch.reduce(evolve, state);
    for (const groupId of Object.keys(state.groups)) {
      const net = Object.values(balances(state, groupId));
      if (net.reduce((total, n) => total + BigInt(n), 0n) !== 0n) throw new Error('Unbalanced group');
    }
    if (first.groupId !== null) versions.set(first.groupId, (versions.get(first.groupId) ?? 0) + 1);
    batches.push(batch);
  }
  return { events, state, versions, batches };
}

export type ImportOptions = { confirmReplace: boolean };
export type ImportResult = { ok: true; eventCount: number } | { ok: false; code: 'invalid-import' | 'confirmation-required' };
