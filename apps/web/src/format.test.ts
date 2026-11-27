import { expect, it } from 'vitest';
import { amount } from './format.js';
import { messages, t } from './locale.js';
it('formats signed paise and en-IN grouping without losing sub-rupee precision', () => {
  expect(amount(70000, true)).toBe('+700.00');
  expect(amount(-1, true)).toBe('-0.01');
  expect(amount(10000001)).toBe('1,00,000.01');
  expect(amount(Number.MAX_SAFE_INTEGER)).toBe('9,00,71,99,25,47,409.91');
});
it('keeps complete UI clauses in the locale map', () => {
  expect(t('transfer', { from: 'Divya', to: 'You' })).toBe('Divya pays You');
  expect(t('groupSummary', { count: 4 })).toBe('4 members');
  expect(Object.keys(messages)).toEqual(['en']);
});
