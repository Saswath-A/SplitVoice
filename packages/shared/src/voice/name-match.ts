export const NAME_MATCH_CONFIG = {
  HIGH: 0.84,
  MARGIN: 0.10,
  LOW: 0.52,
} as const;

export type NameCandidate = {
  id: string;
  name: string;
  aliases?: string[];
};

export type ResolveNameContext = {
  currentUserId?: string;
  recentMembers?: string[];
  recentExpenseMembers?: string[];
  recentExpensesByMember?: Record<string, string>;
  activeGroupMemberIds?: string[];
  otherGroupMemberIds?: string[];
};

export type NameMatchItem = {
  id: string;
  score: number;
  reason: 'pronoun' | 'exact-id' | 'exact-name' | 'exact-alias' | 'phonetic' | 'prefix' | 'fuzzy';
  disambiguator?: string;
};

export type ResolveNameResult = {
  kind: 'exact' | 'confident' | 'ambiguous' | 'none';
  matches: NameMatchItem[];
};

const HONORIFIC_REGEX = /^(?:anna|akka|bhai|ji|sir|da|bro)\b|\b(?:anna|akka|bhai|ji|sir|da|bro)$/g;
const PRONOUNS = new Set([
  'self', 'i', 'me', 'my', 'mine', 'myself',
  'நான்', 'எனக்கு', 'என்னை', 'naan', 'enakku',
  'मैं', 'मुझे', 'मैंने', 'maine', 'mujhe', 'main',
]);

/**
 * Normalizes a spoken or stored name: NFKC, strip diacritics & ZWJ/ZWNJ,
 * lowercase, collapse whitespace, and strip common honorifics/suffixes.
 */
export function normalizeName(raw: string): string {
  const cleaned = raw
    .normalize('NFKC')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .normalize('NFKC')
    .toLocaleLowerCase('en')
    .replace(/\s+/g, ' ')
    .trim();

  let stripped = cleaned;
  for (let i = 0; i < 3; i++) {
    const next = stripped.replace(HONORIFIC_REGEX, '').replace(/\s+/g, ' ').trim();
    if (next === stripped) break;
    stripped = next;
  }
  return stripped || cleaned;
}

/**
 * Light phonetic key for Indian names: collapses aa->a, th->t, dh->d,
 * v<->w, ee->i, oo->u, y->i, double letters, and trailing h.
 */
export function phoneticKey(raw: string): string {
  const norm = normalizeName(raw).replace(/[^a-z0-9\s]/g, '');
  return norm
    .split(' ')
    .filter(Boolean)
    .map(word =>
      word
        .replace(/aa/g, 'a')
        .replace(/ee/g, 'i')
        .replace(/oo/g, 'u')
        .replace(/th/g, 't')
        .replace(/dh/g, 'd')
        .replace(/ck/g, 'k')
        .replace(/v/g, 'w')
        .replace(/y/g, 'i')
        .replace(/(.)\1+/g, '$1')
        .replace(/h$/, ''),
    )
    .join(' ');
}

/** Damerau-Levenshtein distance (adjacent transpositions cost 1). */
export function damerauLevenshtein(a: string, b: string): number {
  const x = Array.from(a);
  const y = Array.from(b);
  const m = x.length;
  const n = y.length;
  if (m === 0) return n;
  if (n === 0) return m;
  if (m > 200 || n > 200) return Math.max(m, n);

  const d: number[][] = Array.from({ length: m + 1 }, () => Array<number>(n + 1).fill(0));
  for (let i = 0; i <= m; i++) d[i]![0] = i;
  for (let j = 0; j <= n; j++) d[0]![j] = j;

  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = x[i - 1] === y[j - 1] ? 0 : 1;
      let val = Math.min(
        d[i - 1]![j]! + 1,
        d[i]![j - 1]! + 1,
        d[i - 1]![j - 1]! + cost,
      );
      if (i > 1 && j > 1 && x[i - 1] === y[j - 2] && x[i - 2] === y[j - 1]) {
        val = Math.min(val, d[i - 2]![j - 2]! + cost);
      }
      d[i]![j] = val;
    }
  }
  return d[m]![n]!;
}

function disambiguatorFor(candidate: NameCandidate, spokenNorm: string, ctx?: ResolveNameContext): string | undefined {
  const recentExpense = ctx?.recentExpensesByMember?.[candidate.id];
  const parts = normalizeName(candidate.name).split(' ');
  const rest = parts.length > 1 && parts[0] === spokenNorm ? candidate.name.trim().split(/\s+/).slice(1).join(' ') : '';
  if (rest && recentExpense) return `${rest} · last in: ${recentExpense}`;
  if (rest) return rest;
  if (recentExpense) return `last in: ${recentExpense}`;
  return undefined;
}

function fuzzyScore(spokenNorm: string, spokenPhonetic: string, targetRaw: string): { score: number; reason: NameMatchItem['reason'] } {
  const targetNorm = normalizeName(targetRaw);
  if (!spokenNorm || !targetNorm) return { score: 0, reason: 'fuzzy' };

  const targetPhonetic = phoneticKey(targetRaw);
  const maxLen = Math.max(Array.from(spokenNorm).length, Array.from(targetNorm).length);
  const dist = damerauLevenshtein(spokenNorm, targetNorm);
  const maxAllowedDist = Math.min(3, Math.max(1, Math.floor(maxLen / 3)));

  if (spokenPhonetic && spokenPhonetic === targetPhonetic && dist <= Math.max(2, maxAllowedDist)) {
    return { score: 0.90, reason: 'phonetic' };
  }

  // First-name / prefix match against full name (e.g. "Karthik" -> "Karthik Raj")
  const targetTokens = targetNorm.split(' ');
  if (!spokenNorm.includes(' ') && targetTokens.length > 1 && targetTokens[0] === spokenNorm) {
    return { score: 0.88, reason: 'prefix' };
  }

  const sim = 1 - dist / maxLen;
  const pDist = spokenPhonetic && targetPhonetic ? damerauLevenshtein(spokenPhonetic, targetPhonetic) : dist;
  const pMax = Math.max(1, Array.from(spokenPhonetic).length, Array.from(targetPhonetic).length);
  const pSim = 1 - pDist / pMax;

  if (dist <= maxAllowedDist || pSim >= 0.75) {
    const score = Math.max(sim, pSim * 0.94);
    return { score: Number(Math.min(0.89, score).toFixed(4)), reason: pSim > sim ? 'phonetic' : 'fuzzy' };
  }

  return { score: Number(Math.max(0, sim).toFixed(4)), reason: 'fuzzy' };
}

export function resolveName(
  spoken: string,
  candidates: NameCandidate[],
  ctx?: ResolveNameContext,
): ResolveNameResult {
  const trimmed = spoken.trim();
  if (!trimmed || candidates.length === 0) return { kind: 'none', matches: [] };

  const spokenNorm = normalizeName(trimmed);

  // b) Pronouns -> currentUser
  if (PRONOUNS.has(spokenNorm) && ctx?.currentUserId) {
    const selfCandidate = candidates.find(c => c.id === ctx.currentUserId);
    if (selfCandidate) {
      return { kind: 'exact', matches: [{ id: selfCandidate.id, score: 1, reason: 'pronoun' }] };
    }
  }

  // c) Exact match on id, normalized name, or normalized alias
  const exactMatches: NameMatchItem[] = [];
  for (const c of candidates) {
    const disambiguator = disambiguatorFor(c, spokenNorm, ctx);
    if (c.id === trimmed) {
      exactMatches.push({ id: c.id, score: 1, reason: 'exact-id', ...(disambiguator ? { disambiguator } : {}) });
      continue;
    }
    if (normalizeName(c.name) === spokenNorm) {
      exactMatches.push({ id: c.id, score: 1, reason: 'exact-name', ...(disambiguator ? { disambiguator } : {}) });
      continue;
    }
    if ((c.aliases ?? []).some(a => normalizeName(a) === spokenNorm)) {
      exactMatches.push({ id: c.id, score: 1, reason: 'exact-alias', ...(disambiguator ? { disambiguator } : {}) });
    }
  }

  if (exactMatches.length === 1) {
    return { kind: 'exact', matches: exactMatches };
  }
  if (exactMatches.length > 1) {
    return { kind: 'ambiguous', matches: exactMatches };
  }

  // Check same-first-name ambiguity: two members with the same first name are ALWAYS ambiguous
  // unless full name or alias was exact (handled above).
  const firstNameMatches = candidates.filter(c => {
    const tokens = normalizeName(c.name).split(' ');
    return tokens.length > 1 && tokens[0] === spokenNorm;
  });

  // d) Fuzzy + phonetic + e) Prefix + f) Tiebreak boosts
  const spokenPhonetic = phoneticKey(trimmed);
  const recentSet = new Set(ctx?.recentMembers ?? []);
  const recentExpenseSet = new Set(ctx?.recentExpenseMembers ?? []);
  const activeGroupSet = new Set(ctx?.activeGroupMemberIds ?? []);
  const otherGroupSet = new Set(ctx?.otherGroupMemberIds ?? []);

  const scored: NameMatchItem[] = [];
  for (const c of candidates) {
    const fields = [c.name, ...(c.aliases ?? [])];
    let best: { score: number; reason: NameMatchItem['reason'] } = { score: 0, reason: 'fuzzy' };
    for (const f of fields) {
      const res = fuzzyScore(spokenNorm, spokenPhonetic, f);
      if (res.score > best.score) best = res;
    }

    if (best.score < NAME_MATCH_CONFIG.LOW) continue;

    let boost = 0;
    const isOtherGroupOnly = otherGroupSet.has(c.id) && !activeGroupSet.has(c.id);
    if (!isOtherGroupOnly) {
      if (recentSet.has(c.id)) boost += 0.04;
      if (recentExpenseSet.has(c.id)) boost += 0.03;
      if (activeGroupSet.has(c.id)) boost += 0.02;
    }

    const finalScore = Number(Math.min(0.96, best.score + boost).toFixed(4));
    const disambiguator = disambiguatorFor(c, spokenNorm, ctx);
    scored.push({
      id: c.id,
      score: finalScore,
      reason: best.reason,
      ...(disambiguator ? { disambiguator } : {}),
    });
  }

  scored.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));

  if (scored.length === 0) return { kind: 'none', matches: [] };

  // Two members with the same first name are ALWAYS ambiguous unless full name or alias was exact
  if (firstNameMatches.length >= 2) {
    return { kind: 'ambiguous', matches: scored };
  }

  const top = scored[0]!;
  const runnerUp = scored[1];
  const topIsOtherGroupOnly = otherGroupSet.has(top.id) && !activeGroupSet.has(top.id);

  // Never auto-resolve on fuzzy score alone for a name that exists in a different group but not this one
  if (topIsOtherGroupOnly) {
    return { kind: 'ambiguous', matches: scored };
  }

  if (
    top.score >= NAME_MATCH_CONFIG.HIGH &&
    (!runnerUp || top.score - runnerUp.score >= NAME_MATCH_CONFIG.MARGIN)
  ) {
    return { kind: 'confident', matches: scored };
  }

  return { kind: 'ambiguous', matches: scored };
}
