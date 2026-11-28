import { z } from 'zod';
import { amountSchema, expensePatchSchema, expenseInputSchema, idSchema } from '../schemas.js';

export const actionIds = [
  'CREATE_GROUP','RENAME_GROUP','SWITCH_GROUP','ARCHIVE_GROUP','RESTORE_GROUP','LIST_GROUPS',
  'ADD_MEMBER','ADD_MEMBERS','RENAME_MEMBER','REMOVE_MEMBER','LIST_MEMBERS','SET_CURRENT_USER',
  'CREATE_EXPENSE','CREATE_MULTIPLE_EXPENSES','UPDATE_EXPENSE','REVERSE_EXPENSE','RESTORE_EXPENSE',
  'CHANGE_PAYER','SET_MULTIPLE_PAYERS','CHANGE_DESCRIPTION','CHANGE_EXPENSE_DATE','CHANGE_CATEGORY','CHANGE_TAX',
  'GET_EXPENSE_DETAILS','LIST_EXPENSES','SEARCH_EXPENSES',
  'SET_EQUAL_SPLIT','SET_EXACT_SPLIT','SET_PERCENTAGE_SPLIT','SET_SHARE_SPLIT','EXCLUDE_MEMBER','INCLUDE_MEMBER','SET_PARTICIPANTS','GET_SPLIT_DETAILS',
  'GET_MY_BALANCE','GET_MEMBER_BALANCE','GET_PAIRWISE_BALANCE','GET_GROUP_BALANCES','EXPLAIN_BALANCE',
  'RECORD_SETTLEMENT','UPDATE_SETTLEMENT','REVERSE_SETTLEMENT','SUGGEST_SETTLEMENTS','GET_SETTLEMENT_HISTORY','GENERATE_PAYMENT_LINK','GENERATE_PAYMENT_QR',
  'ADD_PERSONAL_EXPENSE','UPDATE_PERSONAL_EXPENSE','REVERSE_PERSONAL_EXPENSE','GET_TOTAL_SPENDING','GET_CATEGORY_SPENDING','GET_GROUP_SPENDING','GET_SPENDING_SUMMARY',
  'UNDO_LAST_ACTION','CONFIRM_ACTION','CANCEL_ACTION','MODIFY_PENDING_ACTION','CLARIFY','READ_ALOUD','NAVIGATE','EXPORT_BACKUP','IMPORT_BACKUP','HELP','UNSUPPORTED',
] as const;
export type ActionId = typeof actionIds[number];
const empty = z.strictObject({});
const member = z.strictObject({ member: idSchema });
export const expenseReference = z.union([idSchema, z.strictObject({ title: z.string().min(1), date: z.iso.date() })]);
const expense = z.strictObject({ expense: expenseReference });
const allocation = z.strictObject({ member: idSchema, amount: amountSchema });
const values = z.record(idSchema, amountSchema);
export const expenseChangesSchema = expensePatchSchema;
const query = z.strictObject({ title: z.string().optional(), from: z.iso.date().optional(), to: z.iso.date().optional() });
const name = z.string().trim().min(1);
const positive = amountSchema.refine(n => n > 0);
const disabled = Object.fromEntries(actionIds.map(id => [id, empty])) as Record<ActionId, typeof empty>;
export const actionInputs = {
  ...disabled,
  CREATE_GROUP: z.strictObject({ name }), RENAME_GROUP: z.strictObject({ name }),
  SWITCH_GROUP: z.strictObject({ group: idSchema }),
  ADD_MEMBER: z.strictObject({ name }), ADD_MEMBERS: z.strictObject({ names: z.array(name).min(1).max(10) }),
  RENAME_MEMBER: z.strictObject({ member: idSchema, name }), SET_CURRENT_USER: member,
  CREATE_EXPENSE: expenseInputSchema,
  CREATE_MULTIPLE_EXPENSES: z.strictObject({ expenses: z.array(expenseInputSchema).min(1).max(10) }),
  UPDATE_EXPENSE: z.strictObject({ expense: expenseReference, changes: expenseChangesSchema }),
  REVERSE_EXPENSE: expense, RESTORE_EXPENSE: expense,
  CHANGE_PAYER: z.strictObject({ expense: expenseReference, member: idSchema }),
  SET_MULTIPLE_PAYERS: z.strictObject({ expense: expenseReference, payers: z.array(allocation).min(1) }),
  CHANGE_DESCRIPTION: z.strictObject({ expense: expenseReference, title: name }),
  CHANGE_EXPENSE_DATE: z.strictObject({ expense: expenseReference, date: z.iso.date() }),
  CHANGE_TAX: z.strictObject({ expense: expenseReference, tax: amountSchema }),
  GET_EXPENSE_DETAILS: expense, GET_SPLIT_DETAILS: expense,
  LIST_EXPENSES: query, SEARCH_EXPENSES: query,
  SET_EQUAL_SPLIT: expense,
  SET_EXACT_SPLIT: z.strictObject({ expense: expenseReference, values }),
  SET_PERCENTAGE_SPLIT: z.strictObject({ expense: expenseReference, values }),
  SET_SHARE_SPLIT: z.strictObject({ expense: expenseReference, values }),
  EXCLUDE_MEMBER: z.strictObject({ expense: expenseReference, member: idSchema }),
  INCLUDE_MEMBER: z.strictObject({ expense: expenseReference, member: idSchema }),
  SET_PARTICIPANTS: z.strictObject({ expense: expenseReference, members: z.array(idSchema).min(1) }),
  GET_MEMBER_BALANCE: member,
  GET_PAIRWISE_BALANCE: z.strictObject({ member: idSchema }),
  EXPLAIN_BALANCE: z.strictObject({ member: idSchema.optional(), counterparty: idSchema.optional() }),
  RECORD_SETTLEMENT: z.strictObject({ from: idSchema, to: idSchema, amount: positive }),
  UPDATE_SETTLEMENT: z.strictObject({ settlement: idSchema, from: idSchema, to: idSchema, amount: positive }),
  REVERSE_SETTLEMENT: z.strictObject({ settlement: idSchema }),
  GENERATE_PAYMENT_LINK: z.strictObject({ from: idSchema, to: idSchema, amount: positive, payee: name }),
  GENERATE_PAYMENT_QR: z.strictObject({ from: idSchema, to: idSchema, amount: positive, payee: name }),
  ADD_PERSONAL_EXPENSE: z.strictObject({ title: name, amount: amountSchema }),
  UNDO_LAST_ACTION: z.strictObject({ commandId: idSchema.optional() }),
  MODIFY_PENDING_ACTION: z.strictObject({ changes: expenseChangesSchema }),
  NAVIGATE: z.strictObject({ screen: z.enum(['groups','ledger','addExpense','debts','personal','explain','backup','settings','back']) }),
  IMPORT_BACKUP: z.strictObject({ json: z.string() }),
  CLARIFY: z.strictObject({ question: z.string().optional() }),
  UNSUPPORTED: z.strictObject({ reason: z.string().optional() }),
} as const;
export type Action = { [K in ActionId]: { action: K; params: z.output<(typeof actionInputs)[K]> } }[ActionId];
export const actionSchema = z.discriminatedUnion('action', actionIds.map(id =>
  z.strictObject({ action: z.literal(id), params: actionInputs[id] }),
) as unknown as [z.ZodObject, ...z.ZodObject[]]) as unknown as z.ZodType<Action>;
export function action<K extends ActionId>(id: K, params: z.input<(typeof actionInputs)[K]>): Action {
  return actionSchema.parse({ action: id, params });
}
