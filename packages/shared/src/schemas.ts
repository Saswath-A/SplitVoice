import { z } from 'zod';

export const idSchema = z.string().trim().min(1);
export const amountSchema = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const nameSchema = z.string().trim().min(1);
export const splitSchema = z.enum(['equal', 'exact', 'percent', 'shares']);
const allocationSchema = z.strictObject({ member: idSchema, amount: amountSchema });
export const expenseFields = {
  title: nameSchema,
  total: amountSchema,
  date: z.iso.date().optional(),
  payers: z.array(allocationSchema).min(1),
  sharedBy: z.array(idSchema).default([]),
  excluded: z.array(idSchema).default([]),
  split: splitSchema,
  // TODO(assumption): percent values are integer basis points (10000 = 100%).
  values: z.record(idSchema, amountSchema).optional(),
  // TODO(assumption): item amounts are pre-tax per-member totals in paise.
  items: z.array(allocationSchema).optional(),
  tax: amountSchema.default(0),
  service: amountSchema.default(0),
  tip: amountSchema.default(0),
};
export const expenseInputSchema = z.strictObject(expenseFields);
const changesSchema = z.strictObject({
  title: nameSchema.optional(), total: amountSchema.optional(), date: z.iso.date().optional(),
  payers: z.array(allocationSchema).min(1).optional(),
  sharedBy: z.array(idSchema).optional(), excluded: z.array(idSchema).optional(),
  split: splitSchema.optional(), values: z.record(idSchema, amountSchema).optional(),
  items: z.array(allocationSchema).optional(), tax: amountSchema.optional(),
  service: amountSchema.optional(), tip: amountSchema.optional(),
});
export const expensePatchSchema = changesSchema;
const envelope = {
  source: z.enum(['ui', 'voice', 'ai']), actor: idSchema, idempotencyKey: idSchema,
};
const groupContext = { groupId: idSchema.optional() };
export const singleCommandSchema = z.discriminatedUnion('type', [
  z.strictObject({ ...envelope, type: z.literal('CreateGroup'), name: nameSchema }),
  z.strictObject({ ...envelope, type: z.literal('AddMember'), groupId: idSchema, name: nameSchema }),
  z.strictObject({ ...envelope, type: z.literal('AddNickname'), memberId: idSchema, nickname: nameSchema }),
  z.strictObject({ ...envelope, ...groupContext, type: z.literal('CreateExpense'), ...expenseFields }),
  z.strictObject({ ...envelope, ...groupContext, type: z.literal('EditExpense'), expenseId: idSchema, changes: changesSchema }),
  z.strictObject({ ...envelope, ...groupContext, type: z.literal('DeleteExpense'), expenseId: idSchema }),
  z.strictObject({ ...envelope, ...groupContext, type: z.literal('Undo') }),
  z.strictObject({ ...envelope, ...groupContext, type: z.literal('CommitDraft') }),
  z.strictObject({ ...envelope, ...groupContext, type: z.literal('MarkPaid'), from: idSchema, to: idSchema, amount: amountSchema.refine(n => n > 0) }),
  z.strictObject({ ...envelope, type: z.literal('LogPersonal'), title: nameSchema, amount: amountSchema }),
  z.strictObject({ ...envelope, type: z.literal('RenameGroup'), groupId: idSchema, name: nameSchema }),
  z.strictObject({ ...envelope, type: z.literal('RenameMember'), groupId: idSchema, memberId: idSchema, name: nameSchema }),
  z.strictObject({ ...envelope, type: z.literal('ReversePayment'), groupId: idSchema, paymentEventId: idSchema }),
  z.strictObject({ ...envelope, type: z.literal('EditPayment'), groupId: idSchema, paymentEventId: idSchema, from: idSchema, to: idSchema, amount: amountSchema.refine(n => n > 0) }),
]);
export const commandSchema = z.union([singleCommandSchema, z.strictObject({
  ...envelope, type: z.literal('Batch'), groupId: idSchema,
  commands: z.array(singleCommandSchema).min(1).max(10),
}), z.strictObject({ ...envelope, type: z.literal('Workflow'), commands: z.array(singleCommandSchema).min(1).max(10) })]);
export type Command = z.infer<typeof commandSchema>;
export type ExpenseInput = z.infer<typeof expenseInputSchema>;

export type RejectionCode = 'invalid-command' | 'unknown-group' | 'unknown-member' |
  'ambiguous-member' | 'invalid-money' | 'invalid-split' | 'payer-mismatch' |
  'unknown-expense' | 'draft-open' | 'no-draft' | 'ui-only' | 'nothing-to-undo' |
  'stale-version' | 'version-required' | 'invalid-version' | 'unknown-payment';
export type Rejection = { ok: false; code: RejectionCode; details?: unknown };
export class DomainError extends Error {
  constructor(public code: RejectionCode, public details?: unknown) { super(code); }
}
