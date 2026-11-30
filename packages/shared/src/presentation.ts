import { DomainError } from './schemas.js';
import { safe } from './money.js';

/** Decimal rupees/basis-point percentages, with no floating point arithmetic. */
export function parseDecimalHundredths(input: string): number {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(input.trim());
  if (!match) throw new DomainError('invalid-money');
  return safe(BigInt(match[1]!) * 100n + BigInt((match[2] ?? '').padEnd(2, '0')));
}
export const parseRupees = parseDecimalHundredths;
export function parseShareWeight(input: string): number {
  if (!/^\d+$/.test(input.trim())) throw new DomainError('invalid-split');
  return safe(BigInt(input.trim()));
}
export function moneyParts(paise: number) {
  if (!Number.isSafeInteger(paise)) throw new DomainError('invalid-money');
  const absolute = BigInt(paise) < 0n ? -BigInt(paise) : BigInt(paise);
  return { whole: absolute / 100n, fraction: (absolute % 100n).toString().padStart(2, '0'), sign: paise < 0 ? '-' : paise > 0 ? '+' : '' };
}
export function decimalRupees(paise: number): string {
  const parts = moneyParts(paise);
  return `${parts.sign === '-' ? '-' : ''}${parts.whole}.${parts.fraction}`;
}
export function upiPayment(payee: string, name: string, amount: number): string {
  if (!/^[A-Za-z0-9._-]+@[A-Za-z0-9._-]+$/.test(payee) || amount <= 0) throw new DomainError('invalid-command');
  return `upi://pay?${new URLSearchParams({ pa: payee, pn: name, am: decimalRupees(amount), cu: 'INR' })}`;
}
