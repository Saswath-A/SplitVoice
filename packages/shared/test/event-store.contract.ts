import { describe, expect, it } from 'vitest';
import { balances, createCommandHandler, deterministicRuntime, evolve, initialState, InMemoryEventStore, ledger, replay, type Event, type EventStore, type Result } from '../src/core.js';
const handler = () => createCommandHandler(deterministicRuntime());
function accepted(result: Result): Event[] {
  if (!result.ok) throw new Error(JSON.stringify(result));
  return result.events;
}
const envelope = (key: string) => ({ source: 'ui', actor: 'You', idempotencyKey: key });
const dinner = { type: 'CreateExpense', title: 'Dinner', total: 240000, split: 'equal',
  payers: [{ member: 'You', amount: 150000 }, { member: 'Karthik', amount: 90000 }],
  sharedBy: [], excluded: ['Arun'] };
async function setup(store: EventStore) {
  const events = accepted(await store.execute({ ...envelope('group'), type: 'CreateGroup', name: 'Friends' }));
  const groupId = events[0]!.groupId!;
  let sequence = 0;
  const send = async (payload: Record<string, unknown>) => store.execute({
    ...envelope(`send-${++sequence}`), groupId, ...payload,
  }, { expectedVersion: await store.version(groupId) });
  for (const name of ['You', 'Karthik', 'Divya', 'Arun']) accepted(await send({ type: 'AddMember', name }));
  const state = async () => replay(await store.read());
  return { groupId, send, state, store };
}

export function eventStoreContract(name: string, factory: () => EventStore) {
  describe(`EventStore contract: ${name}`, () => {
    it('runs the dinner golden case, projections, reversal and replay end to end', async () => {
      const t = await setup(factory());
      const event = accepted(await t.send(dinner))[0]!;
      expect(Object.values(balances(await t.state(), t.groupId))).toEqual([70000, 10000, -80000, 0]);
      const events = await t.store.read();
      expect(replay(events)).toEqual(events.reduce(evolve, initialState()));
      if (event.type !== 'ExpenseCommitted') throw new Error('Expected expense');
      accepted(await t.send({ type: 'DeleteExpense', expenseId: event.expense.id }));
      expect((await t.store.read()).slice(0, events.length)).toEqual(events);
      expect(ledger(await t.state(), t.groupId).map(row => row.type)).toEqual(['expense', 'reversal']);
      expect(Object.values(balances(await t.state(), t.groupId))).toEqual([0, 0, 0, 0]);
    });
    it('deduplicates retries before version checks and increments once per command', async () => {
      const t = await setup(factory());
      const version = await t.store.version(t.groupId);
      const command = { ...envelope('retry'), groupId: t.groupId, ...dinner };
      const first = await t.store.execute(command, { expectedVersion: version });
      accepted(first);
      const saved = await t.store.read();
      expect(await t.store.execute(command, { expectedVersion: version })).toEqual(first);
      expect(await t.store.read()).toEqual(saved);
      expect(await t.store.version(t.groupId)).toBe(version + 1);
      const expense = accepted(first)[0]!;
      if (expense.type !== 'ExpenseCommitted') throw new Error('Expected expense');
      accepted(await t.send({ type: 'EditExpense', expenseId: expense.expense.id, changes: { title: 'Edited' } }));
      expect(await t.store.version(t.groupId)).toBe(version + 2); // reversal + replacement = one command
    });
    it('rejects stale, invalid-version and invalid commands without changing data', async () => {
      const t = await setup(factory());
      const before = await t.store.exportJson();
      const version = await t.store.version(t.groupId);
      const command = { ...envelope('rejected'), groupId: t.groupId, ...dinner };
      expect(await t.store.execute(command, { expectedVersion: version - 1 })).toMatchObject({ ok: false, code: 'stale-version' });
      expect(await t.store.execute(command, { expectedVersion: 1.5 })).toMatchObject({ ok: false, code: 'invalid-version' });
      expect(await t.store.execute({ ...command, total: 1 }, { expectedVersion: version })).toMatchObject({ ok: false, code: 'payer-mismatch' });
      expect(await t.store.exportJson()).toBe(before);
      expect(await t.store.version(t.groupId)).toBe(version);
      accepted(await t.store.execute(command, { expectedVersion: version })); // rejection did not reserve key
    });
    it('exports, wipes and imports identical events, balances, versions and dedupe', async () => {
      const t = await setup(factory());
      const command = { ...envelope('roundtrip'), groupId: t.groupId, ...dinner };
      const result = await t.store.execute(command, { expectedVersion: await t.store.version(t.groupId) });
      accepted(result);
      const before = await t.state(), version = await t.store.version(t.groupId);
      const json = await t.store.exportJson();
      expect(JSON.parse(json)).toEqual(await t.store.read());
      expect(await t.store.importJson('[]', { confirmReplace: true })).toEqual({ ok: true, eventCount: 0 });
      expect(await t.store.read()).toEqual([]);
      expect(await t.store.version(t.groupId)).toBe(0);
      expect(await t.store.importJson(json, { confirmReplace: true })).toEqual({ ok: true, eventCount: JSON.parse(json).length });
      expect(await t.state()).toEqual(before);
      expect(await t.store.version(t.groupId)).toBe(version);
      expect(await t.store.execute(command, { expectedVersion: 0 })).toEqual(result);
      expect(JSON.parse(await t.store.exportJson())).toEqual(JSON.parse(json));
    });
    it('requires confirmation and replaces instead of merging', async () => {
      const t = await setup(factory());
      const before = await t.store.exportJson();
      expect(await t.store.importJson('[]', { confirmReplace: false })).toEqual({ ok: false, code: 'confirmation-required' });
      expect(await t.store.exportJson()).toBe(before);
      const other = new InMemoryEventStore(handler());
      accepted(other.execute({ ...envelope('other-group'), type: 'CreateGroup', name: 'Other' }));
      expect((await t.store.importJson(other.exportJson(), { confirmReplace: true })).ok).toBe(true);
      expect(await t.store.read()).toEqual(other.read());
      expect(await t.store.version(t.groupId)).toBe(0);
    });
    it('rejects malformed, tampered, unbalanced, duplicate and impossible histories without replacing', async () => {
      const t = await setup(factory()); accepted(await t.send(dinner));
      const before = await t.store.exportJson(), version = await t.store.version(t.groupId);
      const original = JSON.parse(before) as Event[];
      const change = (fn: (events: Event[]) => void) => { const copy = structuredClone(original); fn(copy); return JSON.stringify(copy); };
      const invalid = ['{', '{}', '[{"type":"unknown"}]',
        change(events => { events.push(events[0]!); }),
        change(events => { events[1]!.id = events[0]!.id; }),
        change(events => { events[1]!.groupId = 'missing'; }),
        change(events => { events.reverse(); }),
        change(events => { events[1]!.idempotencyKey = events[0]!.idempotencyKey; }),
        change(events => { const e = events.at(-1)!; if (e.type === 'ExpenseCommitted') e.expense.deltas[Object.keys(e.expense.deltas)[0]!]!++; }),
        change(events => { const e = events.at(-1)!; if (e.type === 'ExpenseCommitted') { const ids = Object.keys(e.expense.deltas); e.expense.deltas[ids[0]!]!++; e.expense.deltas[ids[1]!]!--; } }),
        change(events => { const e = events.at(-1)!; if (e.type === 'ExpenseCommitted') e.expense.total++; }),
        change(events => { events.at(-1)!.source = 'ai'; }),
      ];
      for (const json of invalid) {
        expect(await t.store.importJson(json, { confirmReplace: true })).toEqual({ ok: false, code: 'invalid-import' });
        expect(await t.store.exportJson()).toBe(before);
        expect(await t.store.version(t.groupId)).toBe(version);
      }
    });
    it('imports draft history, UI commit batches, edit batches, payments and personal entries', async () => {
      const t = await setup(factory());
      const draft = accepted(await t.send({ ...dinner, source: 'voice' }))[0]!;
      if (draft.type !== 'DraftOpened') throw new Error('Expected draft');
      accepted(await t.send({ type: 'EditExpense', expenseId: draft.expense.id, changes: { title: 'Draft edit' } }));
      accepted(await t.send({ type: 'Undo' }));
      accepted(await t.send({ type: 'CommitDraft' }));
      accepted(await t.send({ type: 'EditExpense', expenseId: draft.expense.id, changes: { title: 'Committed edit' } }));
      accepted(await t.send({ type: 'MarkPaid', from: 'Divya', to: 'You', amount: 70000 }));
      accepted(await t.store.execute({ ...envelope('personal'), type: 'LogPersonal', title: 'Coffee', amount: 5000 }));
      const json = await t.store.exportJson(), before = await t.state();
      expect((await t.store.importJson(json, { confirmReplace: true })).ok).toBe(true);
      expect(await t.state()).toEqual(before);
      expect(JSON.parse(await t.store.exportJson())).toEqual(JSON.parse(json));
    });
    it('preserves member order even when event IDs and timestamps do not sort chronologically', async () => {
      const store = factory();
      const root = accepted(await store.execute({ ...envelope('z-group'), type: 'CreateGroup', name: 'Order' }))[0]!;
      const groupId = root.groupId!;
      for (const name of ['z', 'b', 'a']) accepted(await store.execute({ ...envelope(name), type: 'AddMember', groupId, name }, { expectedVersion: await store.version(groupId) }));
      expect(replay(await store.read()).groups[groupId]!.members.map(m => m.name)).toEqual(['z', 'b', 'a']);
    });
    it('tracks versions independently per group, including inferred nickname writes', async () => {
      const t = await setup(factory());
      const version = await t.store.version(t.groupId);
      const other = accepted(await t.store.execute({ ...envelope('second-group'), type: 'CreateGroup', name: 'Other' }))[0]!.groupId!;
      accepted(await t.store.execute({ ...envelope('other-member'), type: 'AddMember', groupId: other, name: 'Someone' }, { expectedVersion: 1 }));
      expect(await t.store.version(t.groupId)).toBe(version);
      accepted(await t.store.execute({ ...envelope('original-expense'), groupId: t.groupId, ...dinner }, { expectedVersion: version }));
      const memberId = (await t.state()).groups[t.groupId]!.members[0]!.id;
      accepted(await t.store.execute({ ...envelope('nickname'), type: 'AddNickname', memberId, nickname: 'Self' }, { expectedVersion: version + 1 }));
      expect(await t.store.version(t.groupId)).toBe(version + 2);
      expect(await t.store.version(other)).toBe(2);
      const json = await t.store.exportJson();
      expect((await t.store.importJson(json, { confirmReplace: true })).ok).toBe(true);
      expect(await t.store.version(t.groupId)).toBe(version + 2);
      expect(await t.store.version(other)).toBe(2);
    });
  });
}
