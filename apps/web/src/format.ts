import { moneyParts } from '@splitvoice/shared';
export function amount(paise: number, signed = false): string {
  const parts = moneyParts(paise);
  const formatted = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    .formatToParts(parts.whole).map(part => part.type === 'fraction' ? parts.fraction : part.value).join('');
  return (parts.sign === '-' || signed ? parts.sign : '') + formatted;
}
export const date = (iso: string) => new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short' }).format(new Date(/^\d{4}-\d{2}-\d{2}$/.test(iso)?`${iso}T12:00:00`:iso));
