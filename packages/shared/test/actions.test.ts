import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { Dexie } from 'dexie';
import { ActionSession, action, actionIds, actionRegistry, actionSchema, balances, createCommandHandler, DexieEventStore,
  InMemoryEventStore, replay, RuleBasedParser, MockParser, parserContext, type EventStore, type ExecutionResult } from '../src/index.js';

let sequence = 0;
const databases: DexieEventStore[] = [];
const runtime = () => ({ now: () => '2026-11-27T12:00:00.000Z', id: (k: string) => `test:${k}`, key: () => `key-${++sequence}` });
afterEach(async () => { for (const s of databases.splice(0)) { s.close(); await Dexie.delete(s.db.name); } });
async function setup(kind = 'memory') {
  const rt = runtime(), store: EventStore = kind === 'memory' ? new InMemoryEventStore(createCommandHandler(rt)) : new DexieEventStore(`actions-${++sequence}`, createCommandHandler(rt));
  if (store instanceof DexieEventStore) databases.push(store);
  const session = new ActionSession(store, rt, async () => {});
  const created = await session.prepare(action('CREATE_GROUP', { name: 'Friends' }));
  expect(created.status).toBe('completed');
  const groupId = created.entities.groupId!;
  const scope = { groupId, actor: 'local-user', now: rt.now(), timeZone: 'Asia/Kolkata', locale: 'en' as const, currency: 'INR' as const };
  session.setScope(scope);
  expect((await session.prepare(action('ADD_MEMBERS', { names: ['You', 'Rahul', 'Arun'] }))).status).toBe('completed');
  const group = replay(await store.read()).groups[groupId]!;
  session.setScope({ ...scope, actor: group.members[0]!.id });
  const net = async () => Object.values(balances(replay(await store.read()), groupId));
  const save = async (result: ExecutionResult) => { expect(result.status, result.response).toBe('preview'); return session.confirm(result.preview!.token); };
  return { session, store, group, net, save, rt, scope: { ...scope, actor: group.members[0]!.id } };
}
describe.each(['memory','dexie'])('actions with %s store', kind => {
  it('runs the acceptance scenario, dedupes confirmation, replays and restores', async () => {
    const t = await setup(kind), before = await t.store.read();
    let preview = await t.session.submit('I paid 1200 for dinner, split equally among everyone.');
    expect(await t.store.read()).toEqual(before);
    expect(preview.preview?.after?.shares).toEqual(Object.fromEntries(t.group.members.map(m => [m.id, 40000])));
    expect((await t.save(preview)).status).toBe('completed');
    expect(await t.net()).toEqual([80000,-40000,-40000]);
    const once = await t.store.read(); await t.session.confirm(preview.preview!.token); expect(await t.store.read()).toEqual(once);
    expect((await t.save(await t.session.submit('Actually change dinner to 1500.'))).status).toBe('completed');
    expect(await t.net()).toEqual([100000,-50000,-50000]);
    expect((await t.save(await t.session.submit('Rahul paid me back 200.'))).status).toBe('completed');
    expect(await t.net()).toEqual([80000,-30000,-50000]);
    const query = await t.session.submit('How much do I owe or receive?');
    expect(query.response).toContain('800.00'); expect(query.status).toBe('completed');
    expect((await t.save(await t.session.submit('Undo the settlement.'))).status).toBe('completed');
    expect(await t.net()).toEqual([100000,-50000,-50000]);
    const backup = await t.store.exportJson(), net = await t.net();
    expect((await t.store.importJson('[]', { confirmReplace: true })).ok).toBe(true);
    expect((await t.store.importJson(backup, { confirmReplace: true })).ok).toBe(true);
    expect(await t.net()).toEqual(net);
    if (t.store instanceof DexieEventStore) { t.store.close(); await t.store.db.open(); expect(await t.net()).toEqual(net); }
  });
  it('rejects stale previews, cancelled commands, read-only writes and dry-run confirmation', async () => {
    const t = await setup(kind), before = await t.store.read();
    const preview = await t.session.submit('I paid 900 for dinner.');
    t.session.cancel(); await t.session.confirm(preview.preview!.token); expect(await t.store.read()).toEqual(before);
    const dry = await t.session.prepare(action('CREATE_EXPENSE', { title: 'dry', total: 90000, payers: [{ member: 'me', amount: 90000 }], split: 'equal' }), { dryRun: true });
    expect((await t.session.confirm(dry.preview!.token)).status).toBe('dry-run'); expect(await t.store.read()).toEqual(before);
    const stale = await t.session.submit('I paid 900 for dinner.');
    await t.session.prepare(action('ADD_MEMBER', { name: 'Priya' }));
    expect((await t.session.confirm(stale.preview!.token)).status).toBe('stale');
    const snapshot = await t.store.read();
    for (const id of ['GET_MY_BALANCE','GET_GROUP_BALANCES','LIST_EXPENSES','GET_SETTLEMENT_HISTORY','SUGGEST_SETTLEMENTS','EXPLAIN_BALANCE'] as const) expect((await t.session.prepare(action(id, {}))).status).toBe('completed');
    expect(await t.store.read()).toEqual(snapshot);
  });
  it('rejects a preview after backup replacement even when the group version stays equal', async () => {
    const t = await setup(kind);
    const preview = await t.session.submit('I paid 900 for dinner');
    const json = await t.store.exportJson(), events = JSON.parse(json) as { type:string; member?:{ name:string } }[];
    events.find(e => e.type === 'MemberAdded')!.member!.name = 'Changed identity';
    expect((await t.store.importJson(JSON.stringify(events), { confirmReplace:true })).ok).toBe(true);
    expect((await t.session.confirm(preview.preview!.token)).status).toBe('stale'); expect(await t.net()).toEqual([0,0,0]);
  });
  it('saves multiple expenses atomically, validates failures and round trips batches', async () => {
    const t = await setup(kind), expense = { title: 'Dinner', total: 60000, payers: [{ member: 'me', amount: 60000 }], split: 'equal' as const };
    const before = await t.store.read();
    expect((await t.session.prepare(action('CREATE_MULTIPLE_EXPENSES', { expenses: [expense, { ...expense, payers: [{ member: 'me', amount: 1 }] }] }))).status).not.toBe('preview');
    expect(await t.store.read()).toEqual(before);
    const saved = await t.save(await t.session.prepare(action('CREATE_MULTIPLE_EXPENSES', { expenses: [expense, { ...expense, title: 'Taxi' }] })));
    expect(saved.entities.expenseIds).toHaveLength(2); expect(await t.net()).toEqual([80000,-40000,-40000]);
    const json = await t.store.exportJson(); expect((await t.store.importJson(json, { confirmReplace: true })).ok).toBe(true);
    expect((await t.save(await t.session.prepare(saved.undo!))).status).toBe('completed'); expect(await t.net()).toEqual([0,0,0]);
  });
  it('edits settlements by reversal and validates new backup events', async () => {
    const t = await setup(kind);
    await t.save(await t.session.submit('I paid 1200 for dinner.'));
    const saved = await t.save(await t.session.submit('Rahul returned 200 to me.'));
    await t.save(await t.session.prepare(action('UPDATE_SETTLEMENT', { settlement: saved.entities.settlementIds![0]!, from: 'Rahul', to: 'me', amount: 10000 })));
    expect(await t.net()).toEqual([70000,-30000,-40000]);
    await t.session.prepare(action('RENAME_GROUP', { name: 'Trip' }));
    await t.session.prepare(action('RENAME_MEMBER', { member: 'Arun', name: 'Aru' }));
    const backup = await t.store.exportJson(); expect(await t.store.importJson(backup, { confirmReplace: true })).toMatchObject({ ok: true });
    expect(await t.net()).toEqual([70000,-30000,-40000]);
    const invalid = backup.replace('Trip', ''); expect((await t.store.importJson(invalid, { confirmReplace: true })).ok).toBe(false);
    expect(JSON.parse(await t.store.exportJson())).toEqual(JSON.parse(backup));
  });
});

it('catalog is complete, strict, unique and disables domain gaps', async () => {
  expect(actionIds.length).toBe(new Set(actionIds).size); expect(Object.keys(actionRegistry)).toEqual([...actionIds]);
  expect(actionSchema.safeParse({ action: 'SET_BALANCE', params: {} }).success).toBe(false);
  expect(actionSchema.safeParse({ action: 'CREATE_EXPENSE', params: { total: 12.5 } }).success).toBe(false);
  const t = await setup();
  for (const id of ['ARCHIVE_GROUP','CHANGE_CATEGORY','CHANGE_EXPENSE_DATE','REMOVE_MEMBER','REVERSE_PERSONAL_EXPENSE'] as const) expect((await t.session.prepare({ action: id, params: {} })).status).toBe('unsupported');
});

it('enforces registry context requirements before read-only results or navigation', async () => {
  const rt = runtime(), store = new InMemoryEventStore(createCommandHandler(rt));
  const session = new ActionSession(store, rt, async () => {});
  for (const input of [action('LIST_EXPENSES', {}), action('SEARCH_EXPENSES', { title:'dinner' }), action('NAVIGATE', { screen:'ledger' })]) {
    expect((await session.prepare(input)).issues[0]?.code).toBe('group-required');
  }
  expect(await store.read()).toEqual([]);
});
it('handles all splits, multiple payers, inclusion/exclusion and explanations through the engine', async () => {
  const t = await setup(); await t.save(await t.session.submit('I paid 500 and Arun paid 300 for groceries.'));
  expect(await t.net()).toEqual([23333,-26667,3334]);
  const expense = replay(await t.store.read()).expenses;
  const id = Object.keys(expense)[0]!, [you,rahul,arun] = t.group.members.map(m => m.id);
  for (const [kind, values] of [['SET_EXACT_SPLIT',{ [you!]: 20000,[rahul!]:30000,[arun!]:30000 }],['SET_PERCENTAGE_SPLIT',{ [you!]:2500,[rahul!]:3750,[arun!]:3750 }],['SET_SHARE_SPLIT',{ [you!]:2,[rahul!]:3,[arun!]:3 }]] as const) {
    await t.save(await t.session.prepare(action(kind, { expense: 'groceries', values }))); const active = Object.values(replay(await t.store.read()).expenses).find(r => !r.reversed)!; expect(Object.values(active.expense.shares)).toEqual([20000,30000,30000]);
  }
  await t.save(await t.session.submit('Split groceries equally.'));
  await t.save(await t.session.submit('Exclude Rahul from the groceries expense.'));
  expect((await t.session.prepare(action('EXPLAIN_BALANCE', { member: 'Rahul' }))).data).toMatchObject({ kind: 'explanation', balance: 0 });
  await t.save(await t.session.submit('Include Rahul in groceries.'));
  await t.save(await t.session.submit('Split groceries between me and Rahul only.'));
  expect(await t.net()).toEqual([10000,-40000,30000]);
});
it('clarifies ambiguous members and expenses without writes and rejects cross-group references', async () => {
  const t = await setup(); await t.session.prepare(action('ADD_MEMBER', { name: 'Rahul' })); const before = await t.store.read();
  const ambiguous = await t.session.submit('Rahul paid 800 for petrol.'); expect(ambiguous.status).toBe('clarification'); expect(ambiguous.issues[0]?.options).toHaveLength(2); expect(await t.store.read()).toEqual(before);
  expect((await t.session.prepare(ambiguous.issues[0]!.options![0]!.action)).status).toBe('preview'); t.session.cancel();
  await t.save(await t.session.submit('I paid 100 for dinner.')); await t.save(await t.session.submit('I paid 200 for dinner.'));
  const snapshot = await t.store.read(); const tie = await t.session.submit('Change dinner to 750.'); expect(tie.status).toBe('clarification'); expect(tie.issues[0]?.options).toHaveLength(2); expect(await t.store.read()).toEqual(snapshot);
  const known = Object.keys(replay(snapshot).expenses)[0]!;
  const newGroup = await t.session.prepare(action('CREATE_GROUP', { name: 'Other' })); t.session.setScope({ ...t.scope, groupId: newGroup.entities.groupId! });
  expect((await t.session.prepare(action('REVERSE_EXPENSE', { expense: known }))).issues[0]?.code).toBe('cross-group');
});
it('rejects unsupported language, malformed mocks, missing amounts and balance-setting intent', async () => {
  const t = await setup();
  for (const input of ['I paid for dinner.', 'I paid -200 for dinner.', "reduce Rahul's balance by 200", 'Exclude him from that expense.']) expect(['clarification','invalid']).toContain((await t.session.submit(input)).status);
  expect((await t.session.submit('நான் 900 செலுத்தினேன்')).status).toBe('unsupported');
  expect((await t.session.submit('{broken', new MockParser())).status).toBe('unsupported');
  const parsed = await new RuleBasedParser().parse("Change yesterday's dinner to 750.", parserContext(await t.session.context())); expect(parsed).toMatchObject({ status:'parsed', action: { params: { expense: { title:'dinner', date:'2026-11-26' } } } });
});

it('scopes conversation to group/identity, traces external amounts and keeps mock execution dry', async () => {
  const t = await setup(), before = await t.store.read();
  const madeUp = action('CREATE_EXPENSE', { title:'dinner', total:90000, payers:[{ member:'me', amount:90000 }], split:'equal' });
  const result = await t.session.submit('I paid 100 for dinner', { id:'ai', parse:async () => ({ status:'parsed', action:madeUp }) });
  expect(result.issues[0]?.code).toBe('amount-provenance'); expect(await t.store.read()).toEqual(before);
  const mock = await t.session.submit(JSON.stringify(madeUp), new MockParser());
  expect(mock.status).toBe('dry-run'); await t.session.confirm(mock.preview!.token); expect(await t.store.read()).toEqual(before);
  const preview = await t.session.submit('I paid 100 for dinner');
  t.session.setScope({ ...t.scope, actor:t.group.members[1]!.id });
  expect(t.session.pendingResult).toBeUndefined(); expect(t.session.history).toHaveLength(0);
  expect((await t.session.confirm(preview.preview!.token)).status).toBe('cancelled'); expect(await t.store.read()).toEqual(before);
});
it('shows exact ambiguous nickname options and searches without selecting similar transactions', async () => {
  const t = await setup();
  for (const m of t.group.members.slice(1)) {
    const result = await t.store.execute({ type:'AddNickname', memberId:m.id, nickname:'R', source:'ui', actor:t.scope.actor, idempotencyKey:t.rt.key() }, { expectedVersion:await t.store.version(t.group.id) }); expect(result.ok).toBe(true);
  }
  const tie = await t.session.submit('R paid 800 for petrol'); expect(tie.issues[0]?.options).toHaveLength(2);
  await t.save(await t.session.submit('I paid 100 for dinner')); await t.save(await t.session.submit('I paid 200 for dinner party'));
  expect((await t.session.submit('Change din to 750')).status).toBe('clarification');
  expect((await t.session.submit('Search expenses for dinner')).data).toMatchObject({ kind:'expenses', expenses:expect.any(Array) });
});
it('pins batch undo to its own command and can undo a settlement edit', async () => {
  const t = await setup(), expense = { title:'Batch', total:30000, payers:[{ member:'me', amount:30000 }], split:'equal' as const };
  const batch = await t.save(await t.session.prepare(action('CREATE_MULTIPLE_EXPENSES', { expenses:[expense,expense] })));
  await t.save(await t.session.submit('I paid 600 for later'));
  await t.save(await t.session.prepare(batch.undo!)); expect(await t.net()).toEqual([40000,-20000,-20000]);
  const pay = await t.save(await t.session.submit('Rahul returned 100 to me'));
  const edit = await t.save(await t.session.prepare(action('UPDATE_SETTLEMENT', { settlement:pay.entities.settlementIds![0]!, from:'Rahul', to:'me', amount:5000 })));
  expect(await t.net()).toEqual([35000,-15000,-20000]);
  await t.save(await t.session.prepare(edit.undo!)); expect(await t.net()).toEqual([30000,-10000,-20000]);
});

it('persists normal parser diagnostics but dry runs never touch the diagnostics table', async () => {
  const t = await setup('dexie'), store = t.store as DexieEventStore;
  const session = new ActionSession(store, t.rt, undefined, async run => { await store.db.transaction('rw', store.db.modelRuns, async () => { await store.db.modelRuns.put(run); }); });
  session.setScope(t.scope);
  await session.submit('I paid 100 for dinner');
  await session.submit('I paid for dinner');
  expect(await store.db.modelRuns.count()).toBe(2);
  const rows = await store.db.modelRuns.toArray(); expect(rows.some(r => r.accepted.length === 1)).toBe(true); expect(rows.some(r => r.rejected.length === 1)).toBe(true);
  await session.submit('I paid 200 for taxi', new RuleBasedParser(), true);
  await session.submit('{broken', new MockParser());
  expect(await store.db.modelRuns.count()).toBe(2); expect(await t.net()).toEqual([0,0,0]);
});

it('modifies pending totals and resolves explicit recent expense/member context', async () => {
  const t = await setup(), before = await t.store.read();
  await t.session.submit('I paid 900 for dinner');
  const changed = await t.session.submit('Change it to 1200');
  expect(changed.preview?.after?.total).toBe(120000); expect(await t.store.read()).toEqual(before);
  await t.save(changed);
  await t.save(await t.session.submit('Change the previous expense to 1500'));
  await t.session.submit("Show Rahul's balance");
  await t.save(await t.session.submit('Exclude him'));
  expect(await t.net()).toEqual([75000,0,-75000]);
});

it('partial action edits preserve omitted tax and exclusions using the existing engine patch schema', async () => {
  const t = await setup(), arun = t.group.members[2]!.id;
  const created = await t.save(await t.session.prepare(action('CREATE_EXPENSE', { title:'Dinner', total:120000, tax:12000, excluded:[arun], payers:[{ member:'me', amount:120000 }], split:'equal' })));
  const renamed = await t.save(await t.session.prepare(action('UPDATE_EXPENSE', { expense:created.entities.expenseIds![0]!, changes:{ title:'Meal' } })));
  expect(await t.net()).toEqual([60000,-60000,0]);
  const preview = await t.session.prepare(action('UPDATE_EXPENSE', { expense:renamed.entities.expenseIds![0]!, changes:{ total:150000 } }));
  expect(preview.preview?.after).toMatchObject({ tax:12000, excluded:[arun] });
  await t.save(preview); expect(await t.net()).toEqual([75000,-75000,0]);
});

it('undoes the named settlement even when an expense was recorded after it', async () => {
  const t = await setup();
  await t.save(await t.session.submit('I paid 1200 for dinner'));
  await t.save(await t.session.submit('Rahul returned 200 to me'));
  await t.save(await t.session.submit('I paid 600 for taxi'));
  const preview = await t.session.submit('Undo the settlement'); expect(preview.actionId).toBe('REVERSE_SETTLEMENT');
  await t.save(preview); expect(await t.net()).toEqual([120000,-60000,-60000]);
});
