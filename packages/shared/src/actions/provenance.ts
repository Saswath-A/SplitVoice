import { parseRupees } from '../presentation.js';
import { sum } from '../money.js';
import type { Action } from './schemas.js';
/** Future external parsers must trace proposed money to the transcript, never context guesses. */
export function hasAmountProvenance(input: string, action: Action): boolean {
  const mentioned = new Set<number>();
  const weights = new Set<number>();
  for (const match of input.matchAll(/(?<![\w.-])\d+(?:\.\d{1,2})?(?![\w.])/g)) {
    try { mentioned.add(parseRupees(match[0])); if (/^\d+$/.test(match[0])) weights.add(Number(match[0])); } catch { return false; }
  }
  function check(value: unknown, key = ''): boolean {
    if (Array.isArray(value)) return value.every(v => check(v));
    if (value !== null && typeof value === 'object') {
      const record = value as Record<string, unknown>;
      return Object.entries(record).every(([k,v]) => {
        if (k === 'values' && v && typeof v === 'object') {
          const split = record.split ?? (action.action === 'SET_SHARE_SPLIT' ? 'shares' : action.action === 'SET_EXACT_SPLIT' ? 'exact' : action.action === 'SET_PERCENTAGE_SPLIT' ? 'percent' : undefined);
          if (!split) return false;
          return Object.values(v).every(n => typeof n === 'number' && (split === 'shares' ? weights : mentioned).has(n));
        }
        if (k === 'total' && typeof v === 'number' && Array.isArray(record.payers)) {
          const payers = record.payers as { amount:number }[];
          if (payers.every(p => mentioned.has(p.amount)) && sum(payers.map(p => p.amount)) === v) return true;
        }
        return check(v, k);
      });
    }
    return typeof value !== 'number' || !['amount','total','tax','service','tip'].includes(key) || value === 0 && ['tax','service','tip'].includes(key) || mentioned.has(value);
  }
  return check(action.params);
}
