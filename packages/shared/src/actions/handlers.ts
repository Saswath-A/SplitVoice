import { balances, createCommandHandler, evolve, explain, settlementHistory, type Expense, type Group, type State } from '../domain.js';
import type { Command, ExpenseInput } from '../schemas.js';
import { DomainError } from '../schemas.js';
import { safe, sum, simplifyDebts } from '../money.js';
import { upiPayment } from '../presentation.js';
import { text } from './text.js';
import { expenseReadback } from '../readback.js';
import { validateEventLog } from '../event-log.js';
import { action, type Action, type ActionId } from './schemas.js';
import { ActionIssue, type Context, type Data, type Plan } from './types.js';

export function expenseViews(context: Context) {
  return Object.values(context.state.expenses).filter(r => r.groupId === context.groupId).map(r => ({
    expense: r.expense, reversed: r.reversed,
    at: context.state.ledger.find(e => e.type === 'expense' && e.expenseId === r.expense.id)!.at,
  }));
}
export function localDate(at: string, zone: string): string {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(at));
  const get = (type: string) => p.find(part => part.type === type)!.value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}
function fail(code: string, message: string): never { throw new ActionIssue({ code, message }); }
function replacePath(input: Action, path: string[], value: string): Action {
  const copy = structuredClone(input);
  let current: Record<string, unknown> = copy as unknown as Record<string, unknown>;
  for (const key of path.slice(0, -1)) current = current[key] as Record<string, unknown>;
  const last = path[path.length - 1]!;
  if (path[path.length - 2] === 'values') { const amount = current[last]; delete current[last]; current[value] = amount; }
  else current[last] = value;
  return copy;
}
export function inputOf(expense: Expense): ExpenseInput {
  const { id: _id, shares: _shares, deltas: _deltas, ...input } = expense;
  return input;
}
/** Resolves only exact identifiers/names/aliases. Similar descriptions never select an expense. */
export function planAction(input: Action, context: Context, commandId: string, id: (key: string) => string): Plan {
  const group: Group | undefined = context.groupId ? context.state.groups[context.groupId] : undefined;
  const requireGroup = () => group ?? fail('group-required', text('groupRequired'));
  const member = (reference: string, path: string[]): string => {
    const g = requireGroup();
    const ref = /^(me|i|myself)$/i.test(reference) ? context.actor : reference;
    const exact = g.members.find(m => m.id === ref);
    if (exact) return exact.id;
    if (Object.values(context.state.groups).some(other => other.id !== g.id && other.members.some(m => m.id === ref))) fail('cross-group', text('crossGroup'));
    const candidates = g.members.filter(m => [m.name, ...m.nicknames].some(n => n.toLocaleLowerCase('en') === ref.toLocaleLowerCase('en')));
    if (!candidates.length) return fail('unknown-member', text('unknownMember', { name: reference }));
    if (candidates.length > 1) throw new ActionIssue({ code: 'ambiguous-member', message: text('memberChoice', { name: reference }), options: candidates.map(m => ({ id: m.id, label: m.name, action: replacePath(input, path, m.id) })) });
    return candidates[0]!.id;
  };
  const expense = (reference: string | { title: string; date: string }): Expense => {
    requireGroup();
    if (typeof reference === 'string' && Object.hasOwn(context.state.expenses, reference) && context.state.expenses[reference]!.groupId !== group!.id) fail('cross-group', text('crossGroup'));
    const candidates = expenseViews(context).filter(r => !r.reversed && (typeof reference === 'string'
      ? r.expense.id === reference || r.expense.title.toLocaleLowerCase('en') === reference.toLocaleLowerCase('en')
      : r.expense.title.toLocaleLowerCase('en') === reference.title.toLocaleLowerCase('en') && localDate(r.at, context.timeZone) === reference.date));
    if (!candidates.length) return fail('unknown-expense', text('unknownExpense'));
    if (candidates.length > 1) throw new ActionIssue({ code: 'ambiguous-expense', message: text('expenseChoice'), options: candidates.map(r => ({ id: r.expense.id,
      label: `${r.expense.title} · ${localDate(r.at, context.timeZone)} · ${r.expense.id}`, action: replacePath(input, ['params', 'expense'], r.expense.id) })) });
    return candidates[0]!.expense;
  };
  const commands: Record<string, unknown>[] = [];
  let previousPayment: ReturnType<typeof settlementHistory>[number] | undefined;
  const resolveValues = (values: Record<string, number>, prefix: string[]) => {
    const entries = Object.entries(values).map(([ref, n]) => [member(ref, [...prefix, ref]), n] as const);
    if (new Set(entries.map(([id]) => id)).size !== entries.length) fail('invalid-participants', text('participants'));
    return Object.fromEntries(entries);
  };
  let data: Data = { kind: 'message' }, effect: Plan['effect'], before: Expense | undefined;
  const add = (type: string, params: Record<string, unknown>) => commands.push({ type, ...params });
  const edit = (reference: string | { title: string; date: string }, changes: Record<string, unknown>) => {
    before = expense(reference);
    if ('total' in changes && !('payers' in changes) && changes.total !== before.total) {
      if (before.payers.length !== 1) fail('payers-required', text('payerRequired'));
      changes = { ...changes, payers: [{ member: before.payers[0]!.member, amount: changes.total }] };
    }
    add('EditExpense', { expenseId: before.id, changes });
  };
  const resolveExpenseInput = (value: ExpenseInput, prefix: string[]) => {
    const selected = value.sharedBy.map((r, i) => member(r, [...prefix, 'sharedBy', String(i)]));
    if (new Set(selected).size !== selected.length) fail('invalid-participants', text('participants'));
    return { ...value,
    payers: value.payers.map((p, i) => ({ ...p, member: member(p.member, [...prefix, 'payers', String(i), 'member']) })),
    excluded: [...new Set([...value.excluded.map((r, i) => member(r, [...prefix, 'excluded', String(i)])), ...(value.split === 'equal' && selected.length ? requireGroup().members.filter(m => !selected.includes(m.id)).map(m => m.id) : [])])],
    sharedBy: selected,
    ...(value.values ? { values: resolveValues(value.values, [...prefix, 'values']) } : {}),
    ...(value.items ? { items: value.items.map((p, i) => ({ ...p, member: member(p.member, [...prefix, 'items', String(i), 'member']) })) } : {}),
  }; };
  switch (input.action) {
    case 'CREATE_GROUP': add('CreateGroup', input.params); break;
    case 'RENAME_GROUP': requireGroup(); add('RenameGroup', input.params); break;
    case 'LIST_GROUPS': data = { kind: 'groups', groups: Object.values(context.state.groups) }; break;
    case 'SWITCH_GROUP': {
      const matches = Object.values(context.state.groups).filter(g => g.id === input.params.group || g.name.toLocaleLowerCase('en') === input.params.group.toLocaleLowerCase('en'));
      if (matches.length !== 1) throw new ActionIssue({ code: 'group-choice', message: text('groupChoice'), options: matches.map(g => ({ id: g.id, label: g.name, action: action('SWITCH_GROUP', { group: g.id }) })) });
      effect = { kind: 'switch-group', groupId: matches[0]!.id }; break;
    }
    case 'ADD_MEMBER': requireGroup(); add('AddMember', input.params); break;
    case 'ADD_MEMBERS': requireGroup(); for (const name of input.params.names) add('AddMember', { name }); break;
    case 'RENAME_MEMBER': add('RenameMember', { memberId: member(input.params.member, ['params','member']), name: input.params.name }); break;
    case 'SET_CURRENT_USER': effect = { kind: 'set-user', memberId: member(input.params.member, ['params','member']) }; break;
    case 'LIST_MEMBERS': data = { kind: 'members', members: requireGroup().members }; break;
    case 'CREATE_EXPENSE': requireGroup(); add('CreateExpense', resolveExpenseInput(input.params, ['params'])); break;
    case 'CREATE_MULTIPLE_EXPENSES': requireGroup(); input.params.expenses.forEach((e, i) => add('CreateExpense', resolveExpenseInput(e, ['params','expenses',String(i)]))); break;
    case 'UPDATE_EXPENSE': {
      const changes = { ...input.params.changes };
      if (changes.payers) changes.payers = changes.payers.map((p, i) => ({ ...p, member: member(p.member, ['params','changes','payers',String(i),'member']) }));
      if (changes.excluded) changes.excluded = changes.excluded.map((r, i) => member(r, ['params','changes','excluded',String(i)]));
      if (changes.sharedBy) changes.sharedBy = changes.sharedBy.map((r, i) => member(r, ['params','changes','sharedBy',String(i)]));
      if (changes.values) changes.values = resolveValues(changes.values, ['params','changes','values']);
      if (changes.items) changes.items = changes.items.map((p, i) => ({ ...p, member: member(p.member, ['params','changes','items',String(i),'member']) }));
      edit(input.params.expense, changes); break;
    }
    case 'REVERSE_EXPENSE': before = expense(input.params.expense); data = { kind: 'expenses', expenses: expenseViews(context).filter(r => r.expense.id === before!.id).map(r => ({ ...r, reversed: true })) }; add('DeleteExpense', { expenseId: before.id }); break;
    case 'CHANGE_PAYER': before = expense(input.params.expense); edit(before.id, { payers: [{ member: member(input.params.member, ['params','member']), amount: before.total }] }); break;
    case 'SET_MULTIPLE_PAYERS': edit(input.params.expense, { payers: input.params.payers.map((p, i) => ({ ...p, member: member(p.member, ['params','payers',String(i),'member']) })) }); break;
    case 'CHANGE_DESCRIPTION': edit(input.params.expense, { title: input.params.title }); break;
    case 'CHANGE_TAX': edit(input.params.expense, { tax: input.params.tax }); break;
    case 'SET_EQUAL_SPLIT': edit(input.params.expense, { split: 'equal' }); break;
    case 'SET_EXACT_SPLIT': case 'SET_PERCENTAGE_SPLIT': case 'SET_SHARE_SPLIT': {
      const split = input.action === 'SET_EXACT_SPLIT' ? 'exact' : input.action === 'SET_PERCENTAGE_SPLIT' ? 'percent' : 'shares';
      const resolved = resolveValues(input.params.values, ['params','values']);
      edit(input.params.expense, { split, values: resolved }); break;
    }
    case 'EXCLUDE_MEMBER': case 'INCLUDE_MEMBER': {
      before = expense(input.params.expense); const resolved = member(input.params.member, ['params','member']);
      const excluded = input.action === 'EXCLUDE_MEMBER' ? [...new Set([...before.excluded, resolved])] : before.excluded.filter(m => m !== resolved);
      edit(before.id, { excluded }); break;
    }
    case 'SET_PARTICIPANTS': {
      const selected = input.params.members.map((m, i) => member(m, ['params','members',String(i)]));
      if (new Set(selected).size !== selected.length) fail('invalid-participants', text('participants'));
      edit(input.params.expense, { sharedBy: selected, excluded: requireGroup().members.filter(m => !selected.includes(m.id)).map(m => m.id) }); break;
    }
    case 'GET_EXPENSE_DETAILS': case 'GET_SPLIT_DETAILS': {
      const e = expense(input.params.expense); data = { kind: 'expenses', expenses: expenseViews(context).filter(r => r.expense.id === e.id) }; break;
    }
    case 'LIST_EXPENSES': case 'SEARCH_EXPENSES': data = { kind: 'expenses', expenses: expenseViews(context).filter(r => !r.reversed &&
      (!input.params.title || r.expense.title.toLocaleLowerCase('en').includes(input.params.title.toLocaleLowerCase('en'))) &&
      (!input.params.from || localDate(r.at, context.timeZone) >= input.params.from) && (!input.params.to || localDate(r.at, context.timeZone) <= input.params.to)) }; break;
    case 'GET_MY_BALANCE': {
      const id = member(context.actor, ['params']); data = { kind: 'balances', balances: { [id]: balances(context.state, requireGroup().id)[id]! } }; break;
    }
    case 'GET_MEMBER_BALANCE': { const id = member(input.params.member, ['params','member']); data = { kind: 'balances', balances: { [id]: balances(context.state, requireGroup().id)[id]! } }; break; }
    case 'GET_GROUP_BALANCES': data = { kind: 'balances', balances: balances(context.state, requireGroup().id) }; break;
    case 'EXPLAIN_BALANCE': {
      if (input.params.counterparty) fail('pairwise-unavailable', text('pairwise'));
      const id = member(input.params.member ?? context.actor, ['params','member']); const info = explain(context.state, requireGroup().id, id);
      data = { kind: 'explanation', member: id, balance: info.balance, entries: info.entries.map(e => ({ title: e.expenseId ? context.state.expenses[e.expenseId]!.expense.title : text('settlement'), amount: e.amount, at: e.at })) }; break;
    }
    case 'RECORD_SETTLEMENT': add('MarkPaid', { from: member(input.params.from, ['params','from']), to: member(input.params.to, ['params','to']), amount: input.params.amount }); break;
    case 'UPDATE_SETTLEMENT': previousPayment = settlementHistory(context.state, requireGroup().id).find(p => p.id === input.params.settlement && !p.reversed); add('EditPayment', { paymentEventId: input.params.settlement, from: member(input.params.from, ['params','from']), to: member(input.params.to, ['params','to']), amount: input.params.amount }); break;
    case 'REVERSE_SETTLEMENT': requireGroup(); data = { kind: 'settlements', heuristic: false, payments: settlementHistory(context.state, group!.id).filter(p => p.id === input.params.settlement).map(p => ({ ...p, reversed: true })) }; add('ReversePayment', { paymentEventId: input.params.settlement }); break;
    case 'GET_SETTLEMENT_HISTORY': data = { kind: 'settlements', heuristic: false, payments: settlementHistory(context.state, requireGroup().id) }; break;
    case 'SUGGEST_SETTLEMENTS': data = { kind: 'settlements', heuristic: true, payments: simplifyDebts(balances(context.state, requireGroup().id)) }; break;
    case 'GENERATE_PAYMENT_LINK': case 'GENERATE_PAYMENT_QR': {
      const from = member(input.params.from, ['params','from']), to = member(input.params.to, ['params','to']);
      if (from === to) fail('invalid-payment', text('paymentMembers'));
      data = { kind: 'payment', uri: upiPayment(input.params.payee, requireGroup().members.find(m => m.id === to)!.name, input.params.amount), from, to, amount: input.params.amount, payee: input.params.payee }; break;
    }
    case 'ADD_PERSONAL_EXPENSE': data = { kind: 'personal', ...input.params }; add('LogPersonal', input.params); break;
    case 'GET_TOTAL_SPENDING': case 'GET_GROUP_SPENDING': case 'GET_SPENDING_SUMMARY': {
      requireGroup(); const expenses = expenseViews(context).filter(r => !r.reversed).map(r => r.expense);
      data = { kind: 'spending', groupTotal: sum(expenses.map(e => e.total)), myShare: sum(expenses.map(e => e.shares[context.actor] ?? 0)), personal: sum(context.state.personal.filter(p => p.actor === context.actor).map(p => p.amount)) }; break;
    }
    case 'UNDO_LAST_ACTION': {
      requireGroup();
      if (context.state.drafts[group!.id]) { add('Undo', {}); break; }
      const payments = settlementHistory(context.state, group!.id);
      const latest = [...context.state.ledger].reverse().find(e => e.groupId === group!.id &&
        context.events.find(event => event.id === e.eventId)?.actor === context.actor &&
        (!input.params.commandId || context.events.find(event => event.id === e.eventId)?.idempotencyKey === input.params.commandId) &&
        (e.type === 'expense' ? !context.state.expenses[e.expenseId!]!.reversed : e.type === 'payment' && payments.some(p => p.id === e.eventId && !p.reversed)));
      if (!latest) fail('nothing-to-undo', text('nothingToUndo'));
      if (latest.type === 'payment') { data = { kind: 'settlements', heuristic: false, payments: payments.filter(p => p.id === latest.eventId).map(p => ({ ...p, reversed: true })) }; add('ReversePayment', { paymentEventId: latest.eventId }); }
      else { before = context.state.expenses[latest.expenseId!]!.expense; data = { kind: 'expenses', expenses: expenseViews(context).filter(r => r.expense.id === before!.id).map(r => ({ ...r, reversed: true })) }; add('DeleteExpense', { expenseId: before.id }); }
      break;
    }
    case 'NAVIGATE': if (!['groups','personal','backup'].includes(input.params.screen)) requireGroup(); effect = { kind: 'navigate', screen: input.params.screen }; break;
    case 'EXPORT_BACKUP': data = { kind: 'backup', json: JSON.stringify(context.events) }; effect = { kind: 'export', json: data.json }; break;
    case 'IMPORT_BACKUP': validateEventLog(input.params.json); break;
    case 'READ_ALOUD': {
      if (!context.pendingAction || context.pendingAction.action !== 'CREATE_EXPENSE') fail('preview-required', text('previewRequired'));
      const { pendingAction: _pending, ...withoutPending } = context;
      const preview = planAction(context.pendingAction, withoutPending, `${commandId}:read`, id);
      if (!preview.after) fail('preview-required', text('previewRequired'));
      const message = expenseReadback(preview.after, requireGroup(), context.actor); effect = { kind: 'read-aloud', ...message }; break;
    }
    case 'HELP': data = { kind: 'help', actions: [] }; break;
    case 'CLARIFY': fail('clarification', input.params.question ?? text('clarify'));
    default: fail('unsupported', text('unsupported'));
  }
  const base = { source: 'ui' as const, actor: context.actor, idempotencyKey: commandId };
  const core = commands.map((cmd, i) => ({ ...cmd, ...base, ...(group && cmd.type !== 'CreateGroup' && cmd.type !== 'LogPersonal' ? { groupId: group.id } : {}), idempotencyKey: commands.length > 1 ? `${commandId}:part:${i}` : commandId })) as Command[];
  const command = core.length > 1 ? { ...base, type: 'Batch' as const, groupId: requireGroup().id, commands: core } : core[0];
  let next: State = context.state, after: Expense | undefined;
  let undo: Action | undefined;
  if (command) {
    const result = createCommandHandler({ now: () => context.now, id })(context.state, command);
    if (!result.ok) throw new DomainError(result.code, result.details);
    next = result.events.reduce(evolve, context.state);
    const committed = result.events.filter(e => e.type === 'ExpenseCommitted');
    const last = committed[committed.length - 1];
    if (last?.type === 'ExpenseCommitted') {
      after = last.expense;
      data = { kind: 'expenses', expenses: committed.map(e => ({ expense: e.expense, at: e.at, reversed: false })) };
      undo = before ? action('UPDATE_EXPENSE', { expense: after.id, changes: inputOf(before) }) : action('REVERSE_EXPENSE', { expense: after.id });
    }
    const payment = result.events.find(e => e.type === 'PaymentRecorded');
    if (payment?.type === 'PaymentRecorded') {
      data = { kind: 'settlements', heuristic: false, payments: [{ id: payment.id, from: payment.from, to: payment.to, amount: payment.amount, at: payment.at }] };
      undo = previousPayment ? action('UPDATE_SETTLEMENT', { settlement: payment.id, from: previousPayment.from, to: previousPayment.to, amount: previousPayment.amount }) : action('REVERSE_SETTLEMENT', { settlement: payment.id });
    }
    if (input.action === 'CREATE_MULTIPLE_EXPENSES') undo = action('UNDO_LAST_ACTION', { commandId }); // Session expands the whole saved batch on undo.
    if (input.action === 'CREATE_GROUP') data = { kind: 'groups', groups: Object.values(next.groups).filter(g => !context.state.groups[g.id]) };
    if (input.action === 'ADD_MEMBER' || input.action === 'ADD_MEMBERS') data = { kind: 'members', members: next.groups[group!.id]!.members };
  }
  const beforeBalances = group ? balances(context.state, group.id) : {};
  const afterBalances = group ? balances(next, group.id) : {};
  const balanceChanges = Object.fromEntries(Object.keys(afterBalances).map(m => [m, safe(BigInt(afterBalances[m]!) - BigInt(beforeBalances[m] ?? 0))]));
  const plan: Plan = { action: input, commands: command ? [command as Command] : [], data,
    expectedVersion: group ? context.versions[group.id] ?? 0 : 0, expectedLog: JSON.stringify(context.events), commandId, at: context.now, balanceChanges,
    ...(group && input.action !== 'CREATE_GROUP' && input.action !== 'ADD_PERSONAL_EXPENSE' ? { groupId: group.id } : {}), ...(effect ? { effect } : {}), ...(before ? { before } : {}), ...(after ? { after } : {}), ...(undo ? { undo } : {}),
  };
  return plan;
}
