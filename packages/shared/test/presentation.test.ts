import { expect, it } from 'vitest';
import fc from 'fast-check';
import { parseRupees, parseShareWeight, decimalRupees, upiPayment } from '../src/index.js';
it('round-trips safe whole paise through decimal rupees', () => {
  fc.assert(fc.property(fc.integer({ min: 0, max: Number.MAX_SAFE_INTEGER }), value => {
    expect(parseRupees(decimalRupees(value))).toBe(value);
  }));
});
it('rejects imprecise, negative and unsafe input', () => {
  for (const value of ['1.001', '-1', '1e3', '1,000', '', '90071992547409.92']) expect(() => parseRupees(value)).toThrow();
  expect(parseShareWeight('3')).toBe(3);
  for (const value of ['', '1.5', '1e3', '-1', '9007199254740992']) expect(() => parseShareWeight(value)).toThrow();
});
it('builds exact UPI amounts and preserves the recipient', () => {
  const link = new URL(upiPayment('you@upi', 'You', 70000));
  expect(link.searchParams.get('am')).toBe('700.00');
  expect(link.searchParams.get('pa')).toBe('you@upi');
  expect(() => upiPayment('invalid', 'You', 1)).toThrow();
});
