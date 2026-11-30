import type { Expense, Group } from './domain.js';

export type Readback = { text: string; speech: string };
// Each entry is a complete clause with placeholders, never English fragments.
export const englishTemplates = {
  'paid.me': 'You paid ₹{amount}',
  'paid.other': '{name} paid ₹{amount}',
  group: '{count} in the group',
  excluded: '{names} left out',
  'share.equal': '{count} share ₹{total}, ₹{each} each',
  // TODO(assumption): unequal-share read-back uses per-member clauses.
  'share.member': '{name} shares ₹{amount}',
  confirm: 'Save?',
  'undo.draft': 'Last change removed',
  'undo.committed': 'Last expense reversed',
  'clarify.ambiguous': "Which one is '{nickname}': {options}?",
  'clarify.unknownMember': "'{name}' is not in the group. Add them?",
  'clarify.amountMismatch': 'Payers add up to ₹{paidTotal} but the total is ₹{total}. Which is right?',
  'explain.owe': 'You owe {to} ₹{amount}',
  'settle.confirm': 'Mark {from} as having paid {to} ₹{amount}?',
  'money.speech': '{amount} rupees',
  join: '{left}, {right}',
  summary: '{paid}. {group}. {share}. {confirm}',
} as const;
export type TemplateKey = keyof typeof englishTemplates;
export type TemplateMap = Record<TemplateKey, string>;
export type Locale = { numberLocale: string; templates: TemplateMap };
export type Locales = Record<string, Locale>;
export const locales: Locales = { en: { numberLocale: 'en-IN', templates: englishTemplates } };

function money(paise: number, locale: string, speech: boolean): string {
  if (!Number.isSafeInteger(paise) || paise < 0) throw new Error('Invalid paise');
  const whole = BigInt(paise) / 100n, fraction = BigInt(paise) % 100n;
  const formatter = new Intl.NumberFormat(locale, { useGrouping: !speech });
  const decimal = formatter.formatToParts(1.1).find(p => p.type === 'decimal')!.value;
  return formatter.format(whole) + (fraction ? decimal + fraction.toString().padStart(2, '0').replace(/0$/, '') : '');
}
export function renderTemplate(
  key: TemplateKey, params: Record<string, string | number> = {}, locale = 'en', registry: Locales = locales,
): Readback {
  const entry = registry[locale];
  if (!entry) throw new Error(`Unsupported locale: ${locale}`);
  const template = entry.templates[key];
  const fill = (speech: boolean) => {
    const amounts = template.replace(/₹\{(\w+)\}/g, (_, name: string) => {
      const value = params[name];
      if (typeof value !== 'number') throw new Error(`Missing amount: ${name}`);
      return speech ? entry.templates['money.speech'].replace('{amount}', money(value, entry.numberLocale, true)) : `₹${money(value, entry.numberLocale, false)}`;
    });
    return amounts.replace(/\{(\w+)\}/g, (_, name: string) => {
      const value = params[name];
      if (value === undefined) throw new Error(`Missing placeholder: ${name}`);
      return typeof value === 'number' ? new Intl.NumberFormat(entry.numberLocale, { useGrouping: !speech }).format(value) : value;
    });
  };
  return { text: fill(false), speech: fill(true) };
}

export function expenseReadback(expense: Expense, group: Group, actor: string, locale = 'en', registry: Locales = locales): Readback {
  const render = (key: TemplateKey, params: Record<string, string | number> = {}) => renderTemplate(key, params, locale, registry);
  const combine = (key: TemplateKey, params: Record<string, Readback>): Readback => ({
    text: render(key, Object.fromEntries(Object.entries(params).map(([k, v]) => [k, v.text]))).text,
    speech: render(key, Object.fromEntries(Object.entries(params).map(([k, v]) => [k, v.speech]))).speech,
  });
  const join = (parts: Readback[]): Readback => parts.reduce((left, right) => combine('join', { left, right }));
  const name = (id: string) => {
    const member = group.members.find(m => m.id === id);
    if (!member) throw new Error('Unknown read-back member');
    return member.name;
  };
  const paid = join(expense.payers.map(p => render(p.member === actor ? 'paid.me' : 'paid.other', { name: name(p.member), amount: p.amount })));
  let groupLine = render('group', { count: group.members.length });
  if (expense.excluded.length) groupLine = combine('join', { left: groupLine,
    right: render('excluded', { names: expense.excluded.map(name).join(', ') }) });
  const included = group.members.filter(m => !expense.excluded.includes(m.id) &&
    (expense.split === 'equal' || !expense.sharedBy.length || expense.sharedBy.includes(m.id)));
  const each = expense.shares[included[0]!.id]!;
  const share = included.every(m => expense.shares[m.id] === each)
    ? render('share.equal', { count: included.length, total: expense.total, each })
    : join(included.map(m => render('share.member', { name: m.name, amount: expense.shares[m.id]! })));
  return combine('summary', { paid, group: groupLine, share, confirm: render('confirm') });
}
