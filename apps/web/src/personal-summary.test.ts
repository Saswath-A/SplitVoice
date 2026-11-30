import { describe, expect, test } from 'vitest';
import { initialState, type State } from '@splitvoice/shared';
import { computePersonalSummary } from './personal-summary.js';

describe('computePersonalSummary', () => {
  test('aggregates net group balances, owed/owing totals, group share, and personal entries across groups', () => {
    const state: State = {
      ...initialState(),
      groups: {
        g1: {
          id: 'g1',
          name: 'Dinner Club',
          members: [
            { id: 'm1', name: 'You', nicknames: [] },
            { id: 'm2', name: 'Rahul', nicknames: [] },
          ],
        },
        g2: {
          id: 'g2',
          name: 'Goa Trip',
          members: [
            { id: 'm3', name: 'You', nicknames: [] },
            { id: 'm4', name: 'Arun', nicknames: [] },
          ],
        },
      },
      expenses: {
        e1: {
          groupId: 'g1',
          reversed: false,
          expense: {
            id: 'e1',
            title: 'Dinner',
            total: 120000,
            tax: 0,
            service: 0,
            tip: 0,
            payers: [{ member: 'm1', amount: 120000 }],
            sharedBy: ['m1', 'm2'],
            shares: { m1: 60000, m2: 60000 },
            excluded: [],
            split: 'equal',
            deltas: { m1: 60000, m2: -60000 },
          },
        },
        e2: {
          groupId: 'g2',
          reversed: false,
          expense: {
            id: 'e2',
            title: 'Hotel',
            total: 100000,
            tax: 0,
            service: 0,
            tip: 0,
            payers: [{ member: 'm4', amount: 100000 }],
            sharedBy: ['m3', 'm4'],
            shares: { m3: 50000, m4: 50000 },
            excluded: [],
            split: 'equal',
            deltas: { m3: -50000, m4: 50000 },
          },
        },
      },
      ledger: [
        { eventId: 'ev1', groupId: 'g1', at: '2026-11-30T10:00:00Z', type: 'expense', expenseId: 'e1', deltas: { m1: 60000, m2: -60000 } },
        { eventId: 'ev2', groupId: 'g2', at: '2026-11-30T11:00:00Z', type: 'expense', expenseId: 'e2', deltas: { m3: -50000, m4: 50000 } },
      ],
      personal: [
        { eventId: 'p1', actor: 'm1', title: 'Coffee', amount: 15000, at: '2026-11-30T12:00:00Z' },
      ],
    };

    const summary = computePersonalSummary(state, 'm1', 'You');
    expect(summary.netGroupBalance).toBe(10000); // +600.00 - 500.00 = +100.00
    expect(summary.totalOwedToYou).toBe(60000);
    expect(summary.totalYouOwe).toBe(-50000);
    expect(summary.totalMyGroupShare).toBe(110000); // 600.00 + 500.00
    expect(summary.personalTotal).toBe(15000);
    expect(summary.totalMySpending).toBe(125000); // 1100.00 + 150.00
    expect(summary.groups).toHaveLength(2);
  });
});
