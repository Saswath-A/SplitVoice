import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  allocate, balances, calculateExpense, commandSchema, createCommandHandler,
  deterministicRuntime, DomainError, englishTemplates, evolve, expenseInputSchema,
  expenseReadback, explain, InMemoryEventStore, initialState, ledger, replay,
  renderTemplate, simplifyDebts,
  type Command, type Expense, type Group, type Locales, type Result, type TemplateMap,
} from '../src/index.js';

function accepted(result: Result) {
  if (!result.ok) throw new Error(JSON.stringify(result));
  return result.events;
}
function setup() {
  const handle = createCommandHandler(deterministicRuntime());
  const store = new InMemoryEventStore(handle);
  let sequence = 0;
  const send = (payload: Record<string, unknown>, source: Command['source'] = 'ui') => store.execute({
    source, actor: 'You', idempotencyKey: `command-${++sequence}`, ...payload,
  });
  const created = accepted(send({ type: 'CreateGroup', name: 'Friends' }))[0]!;
  const groupId = created.groupId!;
  for (const name of ['You', 'Karthik', 'Divya', 'Arun']) accepted(send({ type: 'AddMember', groupId, name }));
  const state = () => replay(store.read());
  const group = state().groups[groupId]!;
  const members = group.members.map(m => m.id);
  return { handle, store, send, state, groupId, group, members };
}
const dinner = { type: 'CreateExpense', title: 'Dinner', total: 240000,
  payers: [{ member: 'You', amount: 150000 }, { member: 'Karthik', amount: 90000 }],
  sharedBy: [], excluded: ['Arun'], split: 'equal' };
const input = (total: number) => expenseInputSchema.parse({ title: 'Test', total,
  payers: [{ member: 'a', amount: total }], split: 'equal' });

describe('money properties', () => {
  it('shares always sum to total; ordered largest-remainder ties', () => {
    fc.assert(fc.property(fc.integer({ min: 0, max: Number.MAX_SAFE_INTEGER }),
      fc.array(fc.integer({ min: 1, max: 1000000 }), { minLength: 1, maxLength: 20 }), (total, weights) => {
        const parts = allocate(total, weights);
        expect(parts.reduce((a, n) => a + BigInt(n), 0n)).toBe(BigInt(total));
        expect(parts.every(n => Number.isSafeInteger(n) && n >= 0)).toBe(true);
      }), { numRuns: 500 });
    expect(allocate(100, [1, 1, 1])).toEqual([34, 33, 33]);
    expect(allocate(1, [1, 3, 3])).toEqual([0, 1, 0]);
  });
  it('net balances sum to zero with multiple payers, all split modes, and charges', () => {
    fc.assert(fc.property(fc.integer({ min: 0, max: 100000000 }), fc.nat(10000),
      fc.constantFrom('equal', 'exact', 'percent', 'shares'), (total, weight, mode) => {
        const paid = allocate(total, [weight + 1, 10001 - weight]);
        const base = allocate(total, [2, 3]);
        const values = mode === 'exact' ? { a: base[0]!, b: base[1]! }
          : mode === 'percent' ? { a: weight, b: 10000 - weight } : { a: weight + 1, b: 10001 - weight };
        const expense = calculateExpense({ ...input(total), split: mode,
          payers: [{ member: 'a', amount: paid[0]! }, { member: 'b', amount: paid[1]! }], values }, ['a', 'b']);
        expect(Object.values(expense.shares).reduce((a, n) => a + n, 0)).toBe(total);
        expect(Object.values(expense.deltas).reduce((a, n) => a + n, 0)).toBe(0);
      }), { numRuns: 500 });
  });
  it('accepts payers summing to total and rejects every generated mismatch', () => {
    fc.assert(fc.property(fc.nat(10000000), fc.integer({ min: 1, max: 10000 }), (total, mismatch) => {
      expect(() => calculateExpense(input(total), ['a', 'b'])).not.toThrow();
      expect(() => calculateExpense({ ...input(total), payers: [{ member: 'a', amount: total + mismatch }] }, ['a', 'b']))
        .toThrowError('payer-mismatch');
    }));
  });
  it('allocates each charge proportionally to pre-tax items and conserves paise', () => {
    fc.assert(fc.property(fc.integer({ min: 1, max: 100000 }), fc.integer({ min: 1, max: 100000 }),
      fc.nat(1000), fc.nat(1000), fc.nat(1000), (a, b, tax, service, tip) => {
        const total = a + b + tax + service + tip;
        const result = calculateExpense({ ...input(total), items: [{ member: 'a', amount: a }, { member: 'b', amount: b }], tax, service, tip }, ['a', 'b']);
        expect(result.shares.a! + result.shares.b!).toBe(total);
        expect(result.shares.a).toBe(a + allocate(tax, [a, b])[0]! + allocate(service, [a, b])[0]! + allocate(tip, [a, b])[0]!);
        expect(result.deltas.a! + result.deltas.b!).toBe(0);
      }));
    const result = calculateExpense({ ...input(1150), items: [{ member: 'a', amount: 300 }, { member: 'b', amount: 700 }], tax: 100, service: 30, tip: 20 }, ['a', 'b']);
    expect(result.shares).toEqual({ a: 345, b: 805 });
  });
  it('rejects unsafe amounts, invalid percentages, item mismatches, and empty splits', () => {
    expect(() => allocate(Number.MAX_SAFE_INTEGER + 1, [1])).toThrow('invalid-money');
    expect(() => allocate(1, [0, 0])).toThrow('invalid-split');
    expect(() => calculateExpense({ ...input(100), split: 'percent', values: { a: 50, b: 50 } }, ['a', 'b'])).toThrow('invalid-split');
    expect(() => calculateExpense({ ...input(100), excluded: ['a', 'b'] }, ['a', 'b'])).toThrow('invalid-split');
    expect(() => calculateExpense({ ...input(100), items: [{ member: 'a', amount: 99 }] }, ['a', 'b'])).toThrow('invalid-split');
    expect(() => calculateExpense({ ...input(100), payers: [{ member: 'a', amount: Number.MAX_SAFE_INTEGER }, { member: 'b', amount: 1 }] }, ['a', 'b'])).toThrow('invalid-money');
  });
  it('computes exact, percent, shares and fractional remainder cases explicitly', () => {
    expect(calculateExpense({ ...input(101), split: 'exact', values: { a: 25, b: 76 } }, ['a', 'b']).shares).toEqual({ a: 25, b: 76 });
    expect(calculateExpense({ ...input(101), split: 'percent', values: { a: 2500, b: 7500 } }, ['a', 'b']).shares).toEqual({ a: 25, b: 76 });
    expect(calculateExpense({ ...input(101), split: 'shares', values: { a: 1, b: 3 } }, ['a', 'b']).shares).toEqual({ a: 25, b: 76 });
    expect(calculateExpense(input(101), ['a', 'b']).shares).toEqual({ a: 51, b: 50 });
  });
  it('simplifies debts greedily and settles all balances', () => {
    fc.assert(fc.property(fc.array(fc.integer({ min: 1, max: 100 }), { minLength: 1, maxLength: 10 }), weights => {
      const parts = allocate(10000, weights);
      const net: Record<string, number> = { creditor: 10000, ...Object.fromEntries(parts.map((n, i) => [`debtor-${i}`, -n])) };
      const transfers = simplifyDebts(net);
      for (const p of transfers) { net[p.from]! += p.amount; net[p.to]! -= p.amount; }
      expect(Object.values(net).every(n => n === 0)).toBe(true);
    }));
  });
});

describe('commands, log and projections', () => {
  it('dinner golden case and exclusions ignore sharedBy for equal split', () => {
    const t = setup();
    accepted(t.send({ ...dinner, sharedBy: ['You'] }));
    expect(Object.values(balances(t.state(), t.groupId))).toEqual([70000, 10000, -80000, 0]);
    expect(ledger(t.state(), t.groupId)).toHaveLength(1);
    expect(explain(t.state(), t.groupId, t.members[2]!).balance).toBe(-80000);
    expect(explain(t.state(), t.groupId, t.members[2]!).entries[0]!.amount).toBe(-80000);
  });
  it('in-memory store saves a command once, including after seeded replay', () => {
    const t = setup();
    const command = { ...dinner, source: 'ui', actor: t.members[0], idempotencyKey: 'same' };
    const first = t.store.execute(command);
    const size = t.store.read().length;
    expect(t.store.execute(command)).toEqual(first);
    expect(t.store.read()).toHaveLength(size);
    const seeded = new InMemoryEventStore(t.handle, t.store.read());
    expect(seeded.execute(command)).toEqual(first);
    expect(seeded.read()).toHaveLength(size);
    expect(Object.values(balances(replay(seeded.read()), t.groupId))).toEqual([70000, 10000, -80000, 0]);
  });
  it('clarifies ambiguous nicknames without saving or choosing a member', () => {
    const t = setup();
    for (const memberId of t.members.slice(0, 2)) accepted(t.send({ type: 'AddNickname', memberId, nickname: 'K' }));
    const before = t.store.read();
    const result = t.send({ ...dinner, payers: [{ member: 'k', amount: 240000 }] });
    expect(result).toMatchObject({ ok: false, code: 'ambiguous-member', details: { nickname: 'k', options: [{ id: t.members[0] }, { id: t.members[1] }] } });
    expect(t.store.read()).toEqual(before);
    expect(t.send({ ...dinner, excluded: ['Nobody'] })).toMatchObject({ ok: false, code: 'unknown-member' });
  });
  it('resolves me to actor and preserves group order when sharedBy is reordered', () => {
    const t = setup();
    accepted(t.send({ ...dinner, total: 1, actor: t.members[0], payers: [{ member: 'me', amount: 1 }], excluded: [], sharedBy: [...t.members].reverse() }));
    expect(Object.values(balances(t.state(), t.groupId))).toEqual([0, 0, 0, 0]);
  });
  it('draft changes and undo never affect balances; only ui commits', () => {
    const t = setup();
    const event = accepted(t.send(dinner, 'voice'))[0]!;
    if (event.type !== 'DraftOpened') throw new Error('Expected draft');
    expect(Object.values(balances(t.state(), t.groupId))).toEqual([0, 0, 0, 0]);
    for (const source of ['voice', 'ai'] as const) expect(t.send({ type: 'CommitDraft' }, source)).toMatchObject({ ok: false, code: 'ui-only' });
    accepted(t.send({ type: 'EditExpense', expenseId: event.expense.id, changes: { title: 'Lunch' } }, 'ai'));
    expect(t.state().drafts[t.groupId]!.expense.title).toBe('Lunch');
    accepted(t.send({ type: 'Undo' }));
    expect(t.state().drafts[t.groupId]!.expense.title).toBe('Dinner');
    accepted(t.send({ type: 'CommitDraft' }));
    expect(t.state().drafts[t.groupId]).toBeUndefined();
    expect(Object.values(balances(t.state(), t.groupId))).toEqual([70000, 10000, -80000, 0]);
    accepted(t.send({ type: 'Undo' }));
    expect(Object.values(balances(t.state(), t.groupId))).toEqual([0, 0, 0, 0]);
    expect(ledger(t.state(), t.groupId).map(e => e.type)).toEqual(['expense', 'reversal']);
    expect(t.send({ type: 'Undo' })).toMatchObject({ ok: false, code: 'nothing-to-undo' });
  });
  it('undo draft creation closes it; an open draft takes precedence over committed expenses', () => {
    const t = setup();
    accepted(t.send(dinner));
    accepted(t.send(dinner, 'ai'));
    accepted(t.send({ type: 'Undo' }));
    expect(t.state().drafts[t.groupId]).toBeUndefined();
    expect(ledger(t.state(), t.groupId)).toHaveLength(1);
    expect(Object.values(balances(t.state(), t.groupId))).toEqual([70000, 10000, -80000, 0]);
  });
  it('edits append a reversal and replacement; deletes never erase or reverse twice', () => {
    const t = setup();
    const event = accepted(t.send(dinner))[0]!;
    if (event.type !== 'ExpenseCommitted') throw new Error('Expected expense');
    accepted(t.send({ type: 'EditExpense', expenseId: event.expense.id, changes: { title: 'Updated' } }));
    expect(ledger(t.state(), t.groupId).map(e => e.type)).toEqual(['expense', 'reversal', 'expense']);
    expect(t.send({ type: 'DeleteExpense', expenseId: event.expense.id })).toMatchObject({ ok: false, code: 'unknown-expense' });
    const replacement = Object.values(t.state().expenses).find(e => !e.reversed)!.expense;
    accepted(t.send({ type: 'DeleteExpense', expenseId: replacement.id }));
    expect(Object.values(balances(t.state(), t.groupId))).toEqual([0, 0, 0, 0]);
    expect(t.state().expenses[event.expense.id]!.reversed).toBe(true);
  });
  it('payments settle balances; personal entries do not affect groups', () => {
    const t = setup();
    accepted(t.send(dinner));
    for (const transfer of simplifyDebts(balances(t.state(), t.groupId))) accepted(t.send({ type: 'MarkPaid', ...transfer }));
    accepted(t.send({ type: 'LogPersonal', title: 'Coffee', amount: 5000 }));
    expect(Object.values(balances(t.state(), t.groupId))).toEqual([0, 0, 0, 0]);
    expect(t.state().personal[0]!.amount).toBe(5000);
    expect(t.send({ type: 'MarkPaid', from: 'You', to: 'You', amount: 1 })).toMatchObject({ ok: false });
  });
  it('replay is equivalent to incremental reduction and does not mutate inputs', () => {
    const t = setup(); accepted(t.send(dinner)); accepted(t.send({ type: 'Undo' }));
    const events = t.store.read();
    let state = initialState();
    for (const event of events) {
      const snapshot = structuredClone(state);
      const next = evolve(state, event);
      expect(state).toEqual(snapshot);
      state = next;
    }
    expect(replay(events)).toEqual(state);
    const copy = t.store.read() as unknown as { id: string }[];
    copy[0]!.id = 'corrupted';
    expect(t.store.read()).toEqual(events);
  });
  it('rejects invalid schemas and mismatched payers without data changes', () => {
    const t = setup(); const before = t.store.read();
    for (const total of [1.2, -1, Number.MAX_SAFE_INTEGER + 1, Infinity]) expect(t.send({ ...dinner, total })).toMatchObject({ ok: false, code: 'invalid-command' });
    expect(t.send({ ...dinner, total: 240001 })).toMatchObject({ ok: false, code: 'payer-mismatch' });
    expect(commandSchema.safeParse({ ...dinner, source: 'ai', actor: 'You' }).success).toBe(false);
    expect(t.store.read()).toEqual(before);
  });
  it('rejects invalid merged edits and unknown group keys without throwing', () => {
    const t = setup();
    const event = accepted(t.send(dinner))[0]!;
    if (event.type !== 'ExpenseCommitted') throw new Error('Expected expense');
    const before = t.store.read();
    expect(t.send({ type: 'EditExpense', expenseId: event.expense.id, changes: { total: undefined } }))
      .toMatchObject({ ok: false, code: 'invalid-command' });
    expect(t.send({ ...dinner, groupId: 'constructor' })).toMatchObject({ ok: false, code: 'unknown-group' });
    expect(t.store.read()).toEqual(before);
  });
  it('clock and IDs are reproducible for identical inputs', () => {
    const t = setup();
    const command = { ...dinner, source: 'ui', actor: t.members[0], idempotencyKey: 'deterministic' };
    expect(t.handle(t.state(), command)).toEqual(t.handle(t.state(), command));
    expect(accepted(t.handle(t.state(), command))[0]!.at).toBe('2026-11-27T00:00:00.000Z');
  });
  it('rejects cumulative balance overflow without appending events', () => {
    const t = setup();
    const expense = (total: number) => ({ ...dinner, total, split: 'exact',
      payers: [{ member: t.members[0], amount: total }], excluded: t.members.slice(2),
      values: { [t.members[0]!]: 0, [t.members[1]!]: total } });
    accepted(t.send(expense(Number.MAX_SAFE_INTEGER)));
    const before = t.store.read();
    expect(t.send(expense(1))).toMatchObject({ ok: false, code: 'invalid-money' });
    expect(t.store.read()).toEqual(before);
  });
});

describe('locale-keyed read-back', () => {
  function golden() {
    const t = setup(); const event = accepted(t.send(dinner))[0]!;
    if (event.type !== 'ExpenseCommitted') throw new Error('Expected expense');
    return { expense: event.expense, group: t.group, actor: t.members[0]! };
  }
  it('matches the documented English text and speech byte for byte', () => {
    const { expense, group, actor } = golden();
    const doc = readFileSync(new URL('../../../docs/READBACK.md', import.meta.url), 'utf8');
    const text = doc.split('Golden case text:\n')[1]!.split('\n')[0]!;
    const speech = doc.split('Golden case speech:\n')[1]!.split('\n')[0]!;
    expect(expenseReadback(expense, group, actor)).toEqual({ text, speech });
    expect(speech).not.toMatch(/₹|\d,\d/);
  });
  it('pseudo-locale catches English outside templates in both outputs', () => {
    // Keep punctuation-only composition templates bare, so an outer wrapper
    // cannot hide English accidentally assembled outside a clause template.
    const templates = Object.fromEntries(Object.entries(englishTemplates).map(([key, text]) =>
      [key, /[A-Za-z]/.test(text.replace(/\{\w+\}/g, '')) ? `[[${text}]]` : text])) as TemplateMap;
    const registry: Locales = { xx: { numberLocale: 'en-IN', templates } };
    const { expense, group, actor } = golden();
    const result = expenseReadback(expense, group, actor, 'xx', registry);
    for (const output of [result.text, result.speech]) {
      let depth = 0, outside = '';
      for (let i = 0; i < output.length; i++) {
        if (output.slice(i, i + 2) === '[[') { depth++; i++; }
        else if (output.slice(i, i + 2) === ']]') { depth--; i++; }
        else if (depth === 0) outside += output[i];
      }
      expect(depth).toBe(0);
      expect(outside).not.toMatch(/[A-Za-z]/);
      expect(output).toContain('[[You paid');
      expect(output).toContain('[[Save?]]');
    }
  });
  it('formats paise without floating point and exposes all documented templates', () => {
    expect(renderTemplate('paid.me', { amount: 10000001 })).toEqual({ text: 'You paid ₹1,00,000.01', speech: 'You paid 100000.01 rupees' });
    expect(renderTemplate('undo.draft').text).toBe('Last change removed');
    expect(renderTemplate('undo.committed').speech).toBe('Last expense reversed');
    expect(renderTemplate('clarify.ambiguous', { nickname: 'K', options: 'Karthik, Kumar' }).text).toBe("Which one is 'K': Karthik, Kumar?");
    expect(renderTemplate('clarify.amountMismatch', { paidTotal: 10000, total: 20000 }).speech).toBe('Payers add up to 100 rupees but the total is 200 rupees. Which is right?');
    expect(() => renderTemplate('confirm', {}, 'unknown')).toThrow('Unsupported locale');
  });
});
