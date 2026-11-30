import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { NAME_MATCH_CONFIG, normalizeName, resolveName, type NameCandidate } from '../src/voice/name-match.js';

const team: NameCandidate[] = [
  { id: 'u1', name: 'You', aliases: ['Nisha'] },
  { id: 'u2', name: 'Karthik Raj', aliases: ['KR'] },
  { id: 'u3', name: 'Priya Sharma', aliases: [] },
  { id: 'u4', name: 'Vijay Kumar', aliases: [] },
];

describe('resolveName', () => {
  it('resolves exact names, ids, aliases, diacritics, and honorifics', () => {
    expect(resolveName('Karthik Raj', team)).toMatchObject({ kind: 'exact', matches: [{ id: 'u2', reason: 'exact-name' }] });
    expect(resolveName('u2', team)).toMatchObject({ kind: 'exact', matches: [{ id: 'u2', reason: 'exact-id' }] });
    expect(resolveName('KR', team)).toMatchObject({ kind: 'exact', matches: [{ id: 'u2', reason: 'exact-alias' }] });
    expect(resolveName('Kárthïk\u200D Ráj', team)).toMatchObject({ kind: 'exact', matches: [{ id: 'u2', reason: 'exact-name' }] });
    expect(resolveName('Karthik anna', team)).toMatchObject({ kind: 'confident', matches: [{ id: 'u2', reason: 'prefix' }] });
    expect(resolveName('Priya akka', team)).toMatchObject({ kind: 'confident', matches: [{ id: 'u3', reason: 'prefix' }] });
  });

  it('resolves pronouns to currentUserId', () => {
    expect(resolveName('me', team, { currentUserId: 'u1' })).toMatchObject({ kind: 'exact', matches: [{ id: 'u1', reason: 'pronoun' }] });
    expect(resolveName('myself', team, { currentUserId: 'u1' })).toMatchObject({ kind: 'exact', matches: [{ id: 'u1', reason: 'pronoun' }] });
  });

  it('matches Indian phonetic variants (Karthik/Karthick, Priya/Priyaa, Vijay/Vijai)', () => {
    const singleCandidates: NameCandidate[] = [
      { id: 'c1', name: 'Karthik', aliases: [] },
      { id: 'c2', name: 'Priya', aliases: [] },
      { id: 'c3', name: 'Vijay', aliases: [] },
    ];
    expect(resolveName('Karthick', singleCandidates)).toMatchObject({ kind: 'confident', matches: [{ id: 'c1', reason: 'phonetic' }] });
    expect(resolveName('Priyaa', singleCandidates)).toMatchObject({ kind: 'confident', matches: [{ id: 'c2', reason: 'phonetic' }] });
    expect(resolveName('Vijai', singleCandidates)).toMatchObject({ kind: 'confident', matches: [{ id: 'c3', reason: 'phonetic' }] });
  });

  it('treats same first name as always ambiguous with disambiguators', () => {
    const dupes: NameCandidate[] = [
      { id: 'k1', name: 'Karthik Raj', aliases: [] },
      { id: 'k2', name: 'Karthik Kumar', aliases: [] },
    ];
    const res = resolveName('Karthik', dupes, { recentExpensesByMember: { k1: 'Dinner' } });
    expect(res.kind).toBe('ambiguous');
    expect(res.matches).toHaveLength(2);
    expect(res.matches[0]!.disambiguator).toContain('Raj');
    expect(res.matches[0]!.disambiguator).toContain('last in: Dinner');
    // Exact full name resolves cleanly
    expect(resolveName('Karthik Kumar', dupes).kind).toBe('exact');
  });

  it('returns none when below LOW threshold', () => {
    expect(resolveName('Sanjay', team)).toEqual({ kind: 'none', matches: [] });
  });

  it('learns alias so subsequent lookups are exact', () => {
    const before: NameCandidate[] = [{ id: 'u2', name: 'Karthik Raj', aliases: ['KR'] }];
    expect(resolveName('Kartik', before).kind).not.toBe('exact');
    const withAlias: NameCandidate[] = [{ id: 'u2', name: 'Karthik Raj', aliases: ['KR', 'Kartik'] }];
    expect(resolveName('Kartik', withAlias)).toMatchObject({ kind: 'exact', matches: [{ id: 'u2', reason: 'exact-alias' }] });
  });

  it('never auto-resolves a candidate that only exists in another group', () => {
    const res = resolveName('Karthick', [{ id: 'other1', name: 'Karthik', aliases: [] }], {
      activeGroupMemberIds: [],
      otherGroupMemberIds: ['other1'],
    });
    expect(res.kind).toBe('ambiguous');
  });
});

describe('resolveName property tests', () => {
  const candidateArb = fc.array(
    fc.record({
      id: fc.string({ minLength: 1, maxLength: 8 }),
      name: fc.string({ minLength: 1, maxLength: 20 }),
      aliases: fc.array(fc.string({ minLength: 1, maxLength: 12 }), { maxLength: 3 }),
    }),
    { maxLength: 8 },
  );

  it('is deterministic', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 30 }), candidateArb, (spoken, cands) => {
        expect(resolveName(spoken, cands)).toEqual(resolveName(spoken, cands));
      }),
    );
  });

  it('normalization is idempotent', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 40 }), s => {
        expect(normalizeName(normalizeName(s))).toBe(normalizeName(s));
      }),
    );
  });

  it('never returns confident when two candidates are within MARGIN', () => {
    fc.assert(
      fc.property(fc.string({ minLength: 1, maxLength: 20 }), candidateArb, (spoken, cands) => {
        const res = resolveName(spoken, cands);
        if (res.kind === 'confident' && res.matches.length >= 2) {
          expect(res.matches[0]!.score).toBeGreaterThanOrEqual(NAME_MATCH_CONFIG.HIGH);
          expect(res.matches[0]!.score - res.matches[1]!.score).toBeGreaterThanOrEqual(NAME_MATCH_CONFIG.MARGIN);
        }
      }),
    );
  });
});
