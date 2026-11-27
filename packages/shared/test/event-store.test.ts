import 'fake-indexeddb/auto';
import { Dexie } from 'dexie';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  balances, createCommandHandler, deterministicRuntime, DexieEventStore,
  evolve, initialState, InMemoryEventStore, ledger, replay,
  type Event, type EventStore, type Result,
} from '../src/index.js';

const connections: DexieEventStore[] = [];
const databases = new Set<string>();
let dbSequence = 0;
const handler = () => createCommandHandler(deterministicRuntime());
function openDexie(name = `splitvoice-test-${++dbSequence}`) {
  const store = new DexieEventStore(name, handler());
  connections.push(store); databases.add(name);
  return store;
}
afterEach(async () => {
  vi.restoreAllMocks();
  connections.splice(0).forEach(store => store.close());
  for (const name of databases) await Dexie.delete(name);
  databases.clear();
});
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

// The same contract tests exercise sync and async stores through EventStore.
for (const [name, factory] of [
  ['in-memory', () => new InMemoryEventStore(handler())],
  ['Dexie', () => openDexie()],
] as const) {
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

describe('Dexie persistence and transactions', () => {
  it('persists events, versions and idempotency across close and independent reopen', async () => {
    const store = openDexie(), t = await setup(store);
    const version = await store.version(t.groupId);
    const command = { ...envelope('persisted'), groupId: t.groupId, ...dinner };
    const result = await store.execute(command, { expectedVersion: version }); accepted(result);
    const json = await store.exportJson();
    const name = store.db.name; store.close();
    const reopened = openDexie(name);
    expect(await reopened.exportJson()).toBe(json);
    expect(await reopened.version(t.groupId)).toBe(version + 1);
    expect(await reopened.execute(command, { expectedVersion: version })).toEqual(result);
    expect(Object.values(balances(replay(await reopened.read()), t.groupId))).toEqual([70000, 10000, -80000, 0]);
    expect(reopened.db.tables.map(table => table.name).sort()).toEqual(['events', 'groupVersions', 'idempotencyKeys', 'modelRuns']);
    expect(await reopened.db.modelRuns.count()).toBe(0);
  });
  it('serializes two independent connections: one stale write loses atomically', async () => {
    const first = openDexie(), t = await setup(first), second = openDexie(first.db.name);
    const version = await first.version(t.groupId);
    expect(await second.version(t.groupId)).toBe(version);
    const before = await first.read();
    const results = await Promise.all([
      first.execute({ ...envelope('tab-a'), groupId: t.groupId, ...dinner }, { expectedVersion: version }),
      second.execute({ ...envelope('tab-b'), groupId: t.groupId, ...dinner }, { expectedVersion: version }),
    ]);
    expect(results.filter(r => r.ok)).toHaveLength(1);
    expect(results.find(r => !r.ok)).toMatchObject({ ok: false, code: 'stale-version' });
    expect(await first.read()).toHaveLength(before.length + 1);
    expect(await first.version(t.groupId)).toBe(version + 1);
    expect(await first.db.idempotencyKeys.count()).toBe(before.length + 1);
    expect(Object.values(balances(replay(await second.read()), t.groupId))).toEqual([70000, 10000, -80000, 0]);
    const losingKey = results[0]!.ok ? 'tab-b' : 'tab-a';
    accepted(await second.execute({ ...envelope(losingKey), groupId: t.groupId, ...dinner }, { expectedVersion: version + 1 }));
  });
  it('dedupes simultaneous retries from independent connections', async () => {
    const first = openDexie(), t = await setup(first), second = openDexie(first.db.name);
    const version = await first.version(t.groupId), before = await first.read();
    const command = { ...envelope('concurrent-retry'), groupId: t.groupId, ...dinner };
    const results = await Promise.all([first.execute(command, { expectedVersion: version }), second.execute(command, { expectedVersion: version })]);
    expect(results[0]).toEqual(results[1]); accepted(results[0]!);
    expect(await first.read()).toHaveLength(before.length + 1);
    expect(await first.version(t.groupId)).toBe(version + 1);
  });
  it('requires expectedVersion on existing group writes', async () => {
    const store = openDexie(), t = await setup(store);
    expect(await store.execute({ ...envelope('missing-version'), groupId: t.groupId, ...dinner })).toEqual({ ok: false, code: 'version-required' });
  });
  it('rolls back all event and metadata writes if a later write fails', async () => {
    const store = openDexie(), t = await setup(store);
    const before = await store.exportJson(), version = await store.version(t.groupId);
    const keys = await store.db.idempotencyKeys.toArray();
    vi.spyOn(store.db.groupVersions, 'put').mockRejectedValueOnce(new Error('simulated storage failure'));
    await expect(t.send(dinner)).rejects.toThrow('simulated storage failure');
    expect(await store.exportJson()).toBe(before);
    expect(await store.version(t.groupId)).toBe(version);
    expect(await store.db.idempotencyKeys.toArray()).toEqual(keys);
  });
  it('rolls back replace import if insertion fails after clearing tables', async () => {
    const store = openDexie(), t = await setup(store); accepted(await t.send(dinner));
    const before = await store.exportJson(), version = await store.version(t.groupId);
    const keys = await store.db.idempotencyKeys.toArray();
    await store.db.modelRuns.add({ id: 'reserved-run', input: 'text', rawOutput: '{}', accepted: [], rejected: [], latencyMs: 1, modelId: 'fake' });
    vi.spyOn(store.db.groupVersions, 'bulkAdd').mockRejectedValueOnce(new Error('simulated import failure'));
    await expect(store.importJson(before, { confirmReplace: true })).rejects.toThrow('simulated import failure');
    expect(await store.exportJson()).toBe(before);
    expect(await store.version(t.groupId)).toBe(version);
    expect(await store.db.idempotencyKeys.toArray()).toEqual(keys);
    expect(await store.db.modelRuns.count()).toBe(1);
  });
  it('an invalid import leaves all four tables intact', async () => {
    const store = openDexie(), t = await setup(store); accepted(await t.send(dinner));
    await store.db.modelRuns.add({ id: 'future-run', input: 'text', rawOutput: '{}', accepted: [], rejected: [], latencyMs: 1, modelId: 'fake' });
    const snapshot = async () => Promise.all(store.db.tables.map(table => table.toArray()));
    const before = await snapshot();
    const events = JSON.parse(await store.exportJson()) as Event[];
    const expense = events.at(-1)!;
    if (expense.type !== 'ExpenseCommitted') throw new Error('Expected expense');
    expense.expense.shares[Object.keys(expense.expense.shares)[0]!]!++;
    expect(await store.importJson(JSON.stringify(events), { confirmReplace: true })).toEqual({ ok: false, code: 'invalid-import' });
    expect(await snapshot()).toEqual(before);
  });
});
