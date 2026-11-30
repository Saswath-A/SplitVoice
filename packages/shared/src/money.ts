import { DomainError, type ExpenseInput } from './schemas.js';

export function integer(n: number): number {
  if (!Number.isSafeInteger(n) || n < 0) throw new DomainError('invalid-money');
  return n;
}
export function safe(n: bigint): number {
  if (n > BigInt(Number.MAX_SAFE_INTEGER) || n < BigInt(Number.MIN_SAFE_INTEGER)) {
    throw new DomainError('invalid-money');
  }
  return Number(n);
}
export function sum(values: number[]): number {
  return safe(values.reduce((a, n) => a + BigInt(integer(n)), 0n));
}

/** Largest remainder; input order is the group's member-list order. */
export function allocate(total: number, weights: number[]): number[] {
  integer(total);
  weights.forEach(integer);
  const denominator = weights.reduce((a, n) => a + BigInt(n), 0n);
  if (!weights.length || denominator === 0n) throw new DomainError('invalid-split');
  const parts = weights.map((w, index) => {
    const product = BigInt(total) * BigInt(w);
    return { index, amount: product / denominator, remainder: product % denominator };
  });
  let left = BigInt(total) - parts.reduce((a, p) => a + p.amount, 0n);
  const ranked = [...parts].sort((a, b) => a.remainder === b.remainder
    ? a.index - b.index : a.remainder > b.remainder ? -1 : 1);
  for (const part of ranked) {
    if (left === 0n) break;
    part.amount += 1n;
    left -= 1n;
  }
  return parts.map(p => safe(p.amount));
}

export type CalculatedExpense = ExpenseInput & { shares: Record<string, number>; deltas: Record<string, number> };
export function calculateExpense(input: ExpenseInput, members: string[]): CalculatedExpense {
  if (new Set(members).size !== members.length) throw new DomainError('invalid-split');
  const known = (id: string) => {
    if (!members.includes(id)) throw new DomainError('unknown-member', { name: id });
  };
  [...input.sharedBy, ...input.excluded, ...input.payers.map(p => p.member),
    ...(input.items ?? []).map(p => p.member), ...Object.keys(input.values ?? {})].forEach(known);
  if (new Set(input.sharedBy).size !== input.sharedBy.length ||
      new Set(input.excluded).size !== input.excluded.length) throw new DomainError('invalid-split');
  const participants = members.filter(id => !input.excluded.includes(id) &&
    (input.split === 'equal' || input.sharedBy.length === 0 || input.sharedBy.includes(id)));
  if (!participants.length) throw new DomainError('invalid-split');
  integer(input.total);
  if (sum(input.payers.map(p => p.amount)) !== input.total) throw new DomainError('payer-mismatch', {
    paidTotal: sum(input.payers.map(p => p.amount)), total: input.total,
  });
  const extra = sum([input.tax, input.service, input.tip]);
  if (extra > input.total) throw new DomainError('invalid-money');
  const base = input.total - extra;
  let parts: number[];
  if (input.items) {
    const totals = Object.fromEntries(participants.map(id => [id, 0]));
    for (const item of input.items) {
      if (!participants.includes(item.member)) throw new DomainError('invalid-split');
      totals[item.member] = sum([totals[item.member]!, item.amount]);
    }
    parts = participants.map(id => totals[id]!);
    if (sum(parts) !== base) throw new DomainError('invalid-split');
  } else if (input.split === 'equal') {
    parts = allocate(base, participants.map(() => 1));
  } else {
    const values = input.values;
    if (!values || Object.keys(values).length !== participants.length ||
        participants.some(id => values[id] === undefined)) throw new DomainError('invalid-split');
    const weights = participants.map(id => integer(values[id]!));
    if (input.split === 'exact') {
      if (sum(weights) !== base) throw new DomainError('invalid-split');
      parts = weights;
    } else {
      if (input.split === 'percent' && sum(weights) !== 10000) throw new DomainError('invalid-split');
      parts = allocate(base, weights);
    }
  }
  // Allocate each charge separately in proportion to pre-tax items, never compounded.
  const charges = [input.tax, input.service, input.tip].map(charge => charge === 0
    ? parts.map(() => 0) : allocate(charge, parts));
  const shares = Object.fromEntries(members.map(id => [id, 0]));
  participants.forEach((id, i) => { shares[id] = sum([parts[i]!, ...charges.map(c => c[i]!)]); });
  const deltas = Object.fromEntries(members.map(id => [id, shares[id] === 0 ? 0 : -shares[id]!]));
  for (const payer of input.payers) deltas[payer.member] = safe(BigInt(deltas[payer.member]!) + BigInt(payer.amount));
  return { ...input, shares, deltas };
}

export type Transfer = { from: string; to: string; amount: number };
/** Greedy heuristic; ties follow input member order, not an optimality guarantee. */
export function simplifyDebts(balances: Record<string, number>): Transfer[] {
  const entries = Object.entries(balances);
  if (entries.some(([, n]) => !Number.isSafeInteger(n)) ||
      entries.reduce((a, [, n]) => a + BigInt(n), 0n) !== 0n) throw new DomainError('invalid-money');
  const debtors = entries.filter(([, n]) => n < 0).map(([id, n]) => ({ id, amount: -n }));
  const creditors = entries.filter(([, n]) => n > 0).map(([id, n]) => ({ id, amount: n }));
  const result: Transfer[] = [];
  while (debtors.some(d => d.amount > 0)) {
    debtors.sort((a, b) => b.amount - a.amount);
    creditors.sort((a, b) => b.amount - a.amount);
    const d = debtors[0]!, c = creditors[0]!;
    const amount = Math.min(d.amount, c.amount);
    result.push({ from: d.id, to: c.id, amount });
    d.amount -= amount; c.amount -= amount;
  }
  return result;
}
