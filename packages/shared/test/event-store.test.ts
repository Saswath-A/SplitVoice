import { eventStoreContract } from './event-store.contract.js';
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

eventStoreContract('in-memory', () => new InMemoryEventStore(handler()));
eventStoreContract('Dexie', () => openDexie());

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
