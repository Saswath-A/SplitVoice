import { describe, expect, test } from 'vitest';
import { initialState, type Group, type State } from '@splitvoice/shared';
import { availableMembersForGroup, computePeopleBalances, type SavedMember } from './members-db.js';

describe('members-db helpers', () => {
  const directory: SavedMember[] = [
    { id: 'd1', name: 'You', nameKey: 'you', createdAt: '2026-11-30T00:00:00Z' },
    { id: 'd2', name: 'Rahul', nameKey: 'rahul', createdAt: '2026-11-30T00:00:00Z' },
    { id: 'd3', name: 'Arun', nameKey: 'arun', createdAt: '2026-11-30T00:00:00Z' },
  ];

  test('availableMembersForGroup excludes members already in the group case-insensitively', () => {
    const group: Group = {
      id: 'g1',
      name: 'Trip',
      members: [
        { id: 'm1', name: 'you', nicknames: [] },
        { id: 'm2', name: 'Rahul ', nicknames: [] },
      ],
    };

    const available = availableMembersForGroup(directory, group);
    expect(available.map(m => m.name)).toEqual(['Arun']);
  });

  test('computePeopleBalances aggregates net owed/owing across groups', () => {
    const state: State = {
      ...initialState(),
      groups: {
        g1: {
          id: 'g1',
          name: 'Dinner',
          members: [
            { id: 'm1', name: 'You', nicknames: [] },
            { id: 'm2', name: 'Rahul', nicknames: [] },
          ],
        },
        g2: {
          id: 'g2',
          name: 'Cab',
          members: [
            { id: 'm3', name: 'You', nicknames: [] },
            { id: 'm4', name: 'Rahul', nicknames: [] },
            { id: 'm5', name: 'Arun', nicknames: [] },
          ],
        },
      },
      ledger: [
        { eventId: 'ev1', groupId: 'g1', at: '2026-11-30T10:00:00Z', type: 'expense', deltas: { m1: 40000, m2: -40000 } },
        { eventId: 'ev2', groupId: 'g2', at: '2026-11-30T11:00:00Z', type: 'expense', deltas: { m3: -15000, m4: 30000, m5: -15000 } },
      ],
    };

    const people = computePeopleBalances(state, directory, 'm1', 'You');
    const rahul = people.find(p => p.member.name === 'Rahul')!;
    const arun = people.find(p => p.member.name === 'Arun')!;
    expect(rahul.netBalance).toBe(25000); // +400 from g1, -150 to Rahul in g2 = +250
    expect(rahul.availableGroups).toHaveLength(0);
    expect(arun.netBalance).toBe(0);
    expect(arun.availableGroups.map(g => g.name)).toEqual(['Dinner']);
  });
});
