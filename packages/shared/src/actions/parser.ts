import { parseRupees } from '../presentation.js';
import { sum } from '../money.js';
import { settlementHistory } from '../domain.js';
import { action, actionSchema, type Action } from './schemas.js';
import { expenseViews, localDate } from './handlers.js';
import type { Context } from './types.js';
import { text } from './text.js';

export type ParserContext = {
  activeGroup?: { id: string; name: string; members: { id: string; name: string; aliases: string[] }[] };
  currentUser: string; recentExpenses: { id: string; title: string; date: string }[];
  recentExpenseId?: string; lastOwnExpenseId?: string; lastSettlementId?: string; recentMemberId?: string; pendingCommand?: Action; recentSuccessfulAction?: Action;
  localDate: string; timeZone: string; currency: 'INR'; locale: 'en';
};
export type ParseResult = { status: 'parsed'; action: Action } | { status: 'clarification' | 'unsupported'; code: string; message: string };
export interface ParserAdapter { readonly id: 'rule' | 'mock' | 'ai'; parse(input: string, context: ParserContext): Promise<ParseResult> }
export interface AIParser extends ParserAdapter { readonly id: 'ai' }
export interface SpeechRecognitionProvider { transcribe(audio: Blob, locale: string): Promise<{ transcript: string; lang: string }> }
export interface TextToSpeechProvider { speak(message: { text: string; speech: string }, locale: string): Promise<void> }
export function parserContext(ctx: Context): ParserContext {
  const group = ctx.state.groups[ctx.groupId ?? ''];
  const own = expenseViews(ctx).filter(r => !r.reversed && ctx.events.some(e => e.type === 'ExpenseCommitted' && e.expense.id === r.expense.id && e.actor === ctx.actor)).at(-1);
  const payment = group ? settlementHistory(ctx.state, group.id).filter(p => !p.reversed).at(-1) : undefined;
  return { ...(group ? { activeGroup: { id: group.id, name: group.name, members: group.members.map(m => ({ id: m.id, name: m.name, aliases: m.nicknames })) } } : {}),
    currentUser: ctx.actor, recentExpenses: expenseViews(ctx).filter(r => !r.reversed).slice(-20).map(r => ({ id: r.expense.id, title: r.expense.title, date: localDate(r.at, ctx.timeZone) })),
    ...(ctx.recentExpenseId ? { recentExpenseId: ctx.recentExpenseId } : {}), ...(own ? { lastOwnExpenseId: own.expense.id } : {}), ...(payment ? { lastSettlementId: payment.id } : {}), ...(ctx.recentMemberId ? { recentMemberId: ctx.recentMemberId } : {}),
    ...(ctx.pendingAction ? { pendingCommand: ctx.pendingAction } : {}), ...(ctx.recentAction ? { recentSuccessfulAction: ctx.recentAction } : {}), localDate: localDate(ctx.now, ctx.timeZone), timeZone: ctx.timeZone, currency: ctx.currency, locale: ctx.locale };
}
const number = '(?:₹\\s*|rs\\.?\\s*)?([0-9]+(?:,[0-9]+)*(?:\\.[0-9]{1,2})?)';
const dayBefore = (date: string, days: number) => { const d = new Date(`${date}T12:00:00Z`); d.setUTCDate(d.getUTCDate() - days); return d.toISOString().slice(0, 10); };
export class RuleBasedParser implements ParserAdapter {
  readonly id = 'rule' as const;
  async parse(raw: string, ctx: ParserContext): Promise<ParseResult> {
    const s = raw.trim().replace(/[’‘]/g, "'").replace(/[.!?]+$/, '').trim();
    const parsed = (a: Action): ParseResult => ({ status: 'parsed', action: a });
    const clarify = (key: 'amountRequired' | 'balanceIntent' | 'reference' | 'person'): ParseResult => ({ status: 'clarification', code: 'clarification', message: text(key) });
    const reference = (value: string): string | { title: string; date: string } | undefined => {
      const clean = value.replace(/^the /i, '').replace(/ expense$/i, '').trim();
      if (/^(it|that|previous|last|that expense|previous expense|last expense)$/i.test(clean)) return ctx.recentExpenseId;
      const yesterday = /^yesterday'?s (.+)$/i.exec(clean);
      return yesterday ? { title: yesterday[1]!, date: dayBefore(ctx.localDate, 1) } : clean;
    };
    try {
      if (/\bbalance\b.*\b(?:reduce|increase|set)\b|\b(?:reduce|increase|set)\b.*\bbalance\b/i.test(s)) return clarify('balanceIntent');
      if (/^(?:cancel|never mind)$/i.test(s)) return parsed(action('CANCEL_ACTION', {}));
      if (/^(?:confirm|save)$/i.test(s)) return parsed(action('CONFIRM_ACTION', {}));
      if (/^(?:help|what can you do)$/i.test(s)) return parsed(action('HELP', {}));
      if (/^list groups$/i.test(s)) return parsed(action('LIST_GROUPS', {}));
      if (/^list members$/i.test(s)) return parsed(action('LIST_MEMBERS', {}));
      let m = /^create (?:a )?group (?:called )?(.+)$/i.exec(s);
      if (m) return parsed(action('CREATE_GROUP', { name: m[1]! }));
      m = /^switch to (.+)$/i.exec(s); if (m) return parsed(action('SWITCH_GROUP', { group: m[1]! }));
      m = /^use (.+) as me$/i.exec(s); if (m) return parsed(action('SET_CURRENT_USER', { member: m[1]! }));
      m = /^add (.+)$/i.exec(s);
      if (m && !/\d/.test(m[1]!)) { const names = m[1]!.split(/\s+and\s+|,\s*/i); return parsed(names.length > 1 ? action('ADD_MEMBERS', { names }) : action('ADD_MEMBER', { name: names[0]! })); }
      if (/^(?:how much do i (?:owe|receive)|my balance)$/i.test(s)) return parsed(action('GET_MY_BALANCE', {}));
      if (/^how much do i owe or receive$/i.test(s)) return parsed(action('GET_MY_BALANCE', {}));
      m = /^how much do i owe (.+)$/i.exec(s); if (m) return parsed(action('GET_PAIRWISE_BALANCE', { member: m[1]! }));
      if (/^(?:show )?group balances$/i.test(s)) return parsed(action('GET_GROUP_BALANCES', {}));
      m = /^show (.+)'s balance$/i.exec(s); if (m) return parsed(action('GET_MEMBER_BALANCE', { member: m[1]! }));
      if (/^why do i owe$/i.test(s)) return parsed(action('EXPLAIN_BALANCE', {}));
      m = /^why do i owe (.+?)(?: \d+(?:\.\d+)?)?$/i.exec(s); if (m) return parsed(action('EXPLAIN_BALANCE', { counterparty: m[1]! }));
      if (/^suggest settlements$/i.test(s)) return parsed(action('SUGGEST_SETTLEMENTS', {}));
      if (/^show settlement history$/i.test(s)) return parsed(action('GET_SETTLEMENT_HISTORY', {}));
      if (/^undo my last expense$/i.test(s)) return ctx.lastOwnExpenseId ? parsed(action('REVERSE_EXPENSE', { expense: ctx.lastOwnExpenseId })) : clarify('reference');
      if (/^undo the settlement$/i.test(s)) return ctx.lastSettlementId ? parsed(action('REVERSE_SETTLEMENT', { settlement: ctx.lastSettlementId })) : clarify('reference');
      if (/^undo(?: (?:my last action|last action))?$/i.test(s)) return parsed(action('UNDO_LAST_ACTION', {}));
      if (/^show expenses from last week$/i.test(s)) {
        const d = new Date(`${ctx.localDate}T12:00:00Z`), monday = dayBefore(ctx.localDate, (d.getUTCDay() + 6) % 7);
        return parsed(action('LIST_EXPENSES', { from: dayBefore(monday, 7), to: dayBefore(monday, 1) }));
      }
      if (/^(?:show|list) expenses$/i.test(s)) return parsed(action('LIST_EXPENSES', {}));
      m = /^search expenses for (.+)$/i.exec(s); if (m) return parsed(action('SEARCH_EXPENSES', { title: m[1]! }));
      m = new RegExp(`^(.+?) (?:returned|paid back) ${number} to (.+)$`, 'i').exec(s);
      if (m) return parsed(action('RECORD_SETTLEMENT', { from: m[1]!, amount: parseRupees(m[2]!), to: m[3]! }));
      m = new RegExp(`^(.+?) paid me back ${number}$`, 'i').exec(s);
      if (m) return parsed(action('RECORD_SETTLEMENT', { from: m[1]!, amount: parseRupees(m[2]!), to: 'me' }));
      m = new RegExp(`^(?:actually )?change (.+?) to ${number}$`, 'i').exec(s);
      if (m) {
        if (/^it$/i.test(m[1]!) && ctx.pendingCommand) return parsed(action('MODIFY_PENDING_ACTION', { changes: { total: parseRupees(m[2]!) } }));
        const ref = reference(m[1]!); return ref ? parsed(action('UPDATE_EXPENSE', { expense: ref, changes: { total: parseRupees(m[2]!) } })) : clarify('reference');
      }
      m = /^(exclude|include) (.+?) (?:from|in) (.+)$/i.exec(s);
      if (m) {
        const ref = reference(m[3]!); if (!ref) return clarify('reference');
        let person = m[2]!; if (/^(him|her|them)$/i.test(person)) { if (!ctx.recentMemberId) return clarify('person'); person = ctx.recentMemberId; }
        return parsed(action(m[1]!.toLowerCase() === 'exclude' ? 'EXCLUDE_MEMBER' : 'INCLUDE_MEMBER', { expense: ref, member: person }));
      }
      m = /^(exclude|include) (.+)$/i.exec(s);
      if (m) {
        if (!ctx.recentExpenseId) return clarify('reference');
        const pronoun = /^(him|her|them)$/i.test(m[2]!);
        if (pronoun && !ctx.recentMemberId) return clarify('person');
        return parsed(action(m[1]!.toLowerCase() === 'exclude' ? 'EXCLUDE_MEMBER' : 'INCLUDE_MEMBER', { expense: ctx.recentExpenseId, member: pronoun ? ctx.recentMemberId! : m[2]! }));
      }
      m = /^split (.+?) between (.+?)(?: only)?$/i.exec(s);
      if (m) { const ref = reference(m[1]!); if (!ref) return clarify('reference'); if (/^both of us$/i.test(m[2]!) && !ctx.recentMemberId) return clarify('person'); return parsed(action('SET_PARTICIPANTS', { expense: ref, members: /^both of us$/i.test(m[2]!) ? ['me', ctx.recentMemberId!] : m[2]!.split(/\s+and\s+|,\s*/i) })); }
      m = /^split (.+?) equally$/i.exec(s); if (m) { const ref = reference(m[1]!); return ref ? parsed(action('SET_EQUAL_SPLIT', { expense: ref })) : clarify('reference'); }
      m = /^(.+?) for (.+?)(?:,?\s+split (?:equally )?(?:among|between) (.+))?$/i.exec(s);
      if (m && /\bpaid\b/i.test(m[1]!)) {
        const payers = m[1]!.split(/\s+and\s+/i).map(part => { const p = new RegExp(`^(.+?) paid ${number}$`, 'i').exec(part); if (!p) throw new Error('amount'); return { member: p[1]!, amount: parseRupees(p[2]!) }; });
        const participants = m[3]?.replace(/ only$/i, '');
        const all = !participants || /^everyone$/i.test(participants);
        if (!all && !ctx.activeGroup) return clarify('person');
        const selected = all ? [] : participants!.split(/\s+and\s+|,\s*/i);
        // Preserve name ambiguity for the action resolver; participants become sharedBy for non-equal modes only.
        if (!all) {
          return parsed(action('CREATE_EXPENSE', { title: m[2]!, total: sum(payers.map(p => p.amount)), payers, split: 'equal', sharedBy: selected }));
        }
        return parsed(action('CREATE_EXPENSE', { title: m[2]!, total: sum(payers.map(p => p.amount)), payers, split: 'equal' }));
      }
      if (/\bpaid\b/i.test(s)) return clarify('amountRequired');
      return { status: 'unsupported', code: 'unsupported', message: text('language') };
    } catch { return { status: 'clarification', code: 'invalid-amount', message: text('amountRequired') }; }
  }
}
/** Explicit development adapter: accepts structured action JSON, never claims AI inference. */
export class MockParser implements ParserAdapter {
  readonly id = 'mock' as const;
  async parse(input: string): Promise<ParseResult> {
    try { return { status: 'parsed', action: actionSchema.parse(JSON.parse(input)) }; }
    catch { return { status: 'unsupported', code: 'unsupported', message: text('invalid') }; }
  }
}
