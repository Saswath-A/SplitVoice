import { z } from 'zod';
import { DomainError } from '../schemas.js';
import type { EventStore, Event } from '../domain.js';
import { actionIds, actionInputs, type Action, type ActionId } from './schemas.js';
import { planAction } from './handlers.js';
import { ActionIssue, type Plan, type Context } from './types.js';
import { text } from './text.js';
import { catalogMessages } from './catalog-locale.js';

export const pendingReasons: Partial<Record<ActionId, string>> = {
  ARCHIVE_GROUP: 'The event model has no archival state or visibility rules.',
  RESTORE_GROUP: 'Requires archival state and a restore policy.',
  REMOVE_MEMBER: 'Requires historical membership and outstanding-debt removal rules.',
  RESTORE_EXPENSE: 'Requires explicit restoration lineage; reversing a reversal is not currently defined.',
  CHANGE_EXPENSE_DATE: 'Expenses have recording timestamps, not editable occurrence dates.',
  CHANGE_CATEGORY: 'The expense schema has no category field.',
  GET_PAIRWISE_BALANCE: 'Net group balances do not uniquely establish original pairwise IOUs. Use clearly labelled settlement suggestions.',
  UPDATE_PERSONAL_EXPENSE: 'Personal entries have no edit/reversal command or projection.',
  REVERSE_PERSONAL_EXPENSE: 'Requires a personal-entry reversal event and projection.',
  GET_CATEGORY_SPENDING: 'Requires a persisted category field and category projection.',
};
const readOnly = new Set<ActionId>(['LIST_GROUPS','LIST_MEMBERS','GET_EXPENSE_DETAILS','LIST_EXPENSES','SEARCH_EXPENSES','GET_SPLIT_DETAILS','GET_MY_BALANCE','GET_MEMBER_BALANCE','GET_PAIRWISE_BALANCE','GET_GROUP_BALANCES','EXPLAIN_BALANCE','SUGGEST_SETTLEMENTS','GET_SETTLEMENT_HISTORY','GENERATE_PAYMENT_LINK','GENERATE_PAYMENT_QR','GET_TOTAL_SPENDING','GET_CATEGORY_SPENDING','GET_GROUP_SPENDING','GET_SPENDING_SUMMARY','CLARIFY','READ_ALOUD','EXPORT_BACKUP','HELP','UNSUPPORTED']);
const noConfirmation = new Set<ActionId>(['CREATE_GROUP','RENAME_GROUP','ADD_MEMBER','ADD_MEMBERS','RENAME_MEMBER','SWITCH_GROUP','SET_CURRENT_USER','NAVIGATE','CANCEL_ACTION','MODIFY_PENDING_ACTION','CONFIRM_ACTION']);
const global = new Set<ActionId>(['CREATE_GROUP','SWITCH_GROUP','LIST_GROUPS','HELP','UNSUPPORTED','CLARIFY','NAVIGATE','EXPORT_BACKUP','IMPORT_BACKUP','CANCEL_ACTION','CONFIRM_ACTION','MODIFY_PENDING_ACTION','READ_ALOUD','ADD_PERSONAL_EXPENSE']);
export const ruleExamples: Partial<Record<ActionId, string[]>> = {
  CREATE_GROUP: ['Create a group called Friends'], ADD_MEMBER: ['Add Rahul'], ADD_MEMBERS: ['Add Rahul and Arun'],
  SWITCH_GROUP: ['Switch to Friends'], LIST_GROUPS: ['List groups'], LIST_MEMBERS: ['List members'], SET_CURRENT_USER: ['Use Rahul as me'],
  CREATE_EXPENSE: ['I paid 900 for dinner, split among everyone.', 'I paid 500 and Arun paid 300 for groceries.'],
  UPDATE_EXPENSE: ['Actually change dinner to 1500.', "Change yesterday's dinner to 750.", 'Change it to 800.'],
  REVERSE_EXPENSE: ['Undo my last expense.'], SET_PARTICIPANTS: ['Split dinner between me and Rahul only.'],
  SET_EQUAL_SPLIT: ['Split dinner equally.'], EXCLUDE_MEMBER: ['Exclude Priya from the taxi expense.'], INCLUDE_MEMBER: ['Include Rahul in dinner.'],
  RECORD_SETTLEMENT: ['Rahul returned 200 to me.', 'Rahul paid me back 200.'],
  GET_MY_BALANCE: ['How much do I owe or receive?'], GET_GROUP_BALANCES: ['Show group balances'],
  GET_MEMBER_BALANCE: ["Show Rahul's balance"], EXPLAIN_BALANCE: ['Why do I owe?'],
  GET_PAIRWISE_BALANCE: ['How much do I owe Rahul?'], LIST_EXPENSES: ['Show expenses from last week.'], SEARCH_EXPENSES: ['Search expenses for dinner'],
  SUGGEST_SETTLEMENTS: ['Suggest settlements'], GET_SETTLEMENT_HISTORY: ['Show settlement history'],
  REVERSE_SETTLEMENT: ['Undo the settlement.'], UNDO_LAST_ACTION: ['Undo my last action.'], HELP: ['Help'], CANCEL_ACTION: ['Cancel'],
};
export const catalogLocale = { en: Object.fromEntries(actionIds.map(id => [id, {
  ...catalogMessages.en[id], description: pendingReasons[id] ?? catalogMessages.en[id].description,
  examples: ruleExamples[id] ?? [],
}])) as Record<ActionId, { title: string; description: string; examples: string[] }> };
export type ActionDefinition = {
  id: ActionId; title: string; description: string; category: string;
  inputSchema: z.ZodType; requiredParameters: string[]; optionalParameters: string[];
  contextRequirements: string[]; activeGroupRequired: boolean; validationRules: string[]; examples: string[];
  readOnly: boolean; confirmationPolicy: 'required' | 'none'; undoSupport: 'reversal' | 'none';
  implementationStatus: 'implemented' | 'pending' | 'unsupported'; dependency?: string;
  parserSupport: 'english-subset' | 'structured-only' | 'pending';
  previewHandler: (input: Action, context: Context, commandId: string, id: (key: string) => string) => Plan;
  executionHandler: (plan: Plan, store: EventStore, confirmed: boolean) => Promise<readonly Event[]>;
  errorHandling: 'structured-clarification-or-rejection';
};
export const actionRegistry: Record<ActionId, ActionDefinition> = Object.fromEntries(actionIds.map(id => {
  const schema = actionInputs[id], fields = schema.shape;
  const read = readOnly.has(id), confirmationPolicy = read || noConfirmation.has(id) ? 'none' : 'required';
  const entry: ActionDefinition = {
    id, ...catalogLocale.en[id], category: id.includes('GROUP') ? 'group' : id.includes('MEMBER') || id === 'SET_CURRENT_USER' ? 'member' : id.includes('SPLIT') || id.includes('PARTICIPANT') ? 'split' : id.includes('SETTLEMENT') || id.includes('BALANCE') || id.includes('PAYMENT') ? 'balance and settlement' : id.includes('EXPENSE') || id.includes('PAYER') || id.includes('TAX') || id.includes('DESCRIPTION') || id.includes('CATEGORY') || id.includes('SPENDING') ? 'expense and spending' : 'system',
    inputSchema: schema,
    requiredParameters: Object.entries(fields).filter(([, field]) => !field.isOptional()).map(([key]) => key),
    optionalParameters: Object.entries(fields).filter(([, field]) => field.isOptional()).map(([key]) => key),
    contextRequirements: global.has(id) ? ['selected actor when relevant'] : ['active group', 'known group members', 'selected actor'],
    activeGroupRequired: !global.has(id),
    validationRules: ['Zod strict input validation', 'Exact entity resolution; clarify ties', 'Integer paise; engine recomputes allocations', 'Same-group references only', 'Current preview version and command-key deduplication'],
    readOnly: read, confirmationPolicy, undoSupport: ['CREATE_EXPENSE','CREATE_MULTIPLE_EXPENSES','UPDATE_EXPENSE','RECORD_SETTLEMENT','UPDATE_SETTLEMENT'].includes(id) ? 'reversal' : 'none',
    implementationStatus: id === 'UNSUPPORTED' ? 'unsupported' : pendingReasons[id] ? 'pending' : 'implemented',
    ...(pendingReasons[id] ? { dependency: pendingReasons[id] } : {}),
    parserSupport: pendingReasons[id] ? 'pending' : ruleExamples[id] ? 'english-subset' : 'structured-only',
    previewHandler: planAction,
    executionHandler: async (plan, store, confirmed) => {
      if (entry.implementationStatus !== 'implemented') throw new ActionIssue({ code: 'unsupported', message: entry.dependency ?? text('unsupported') });
      if (entry.confirmationPolicy === 'required' && !confirmed) throw new ActionIssue({ code: 'confirmation-required', message: text('confirmButton') });
      const command = plan.commands[0];
      if (!command) return [];
      const result = await store.execute(command, plan.groupId ? { expectedVersion: plan.expectedVersion,
        expectedGroupLog: JSON.stringify((JSON.parse(plan.expectedLog) as Event[]).filter(e => e.groupId === plan.groupId)) } : undefined);
      if (!result.ok) throw new DomainError(result.code, result.details);
      return result.events;
    },
    errorHandling: 'structured-clarification-or-rejection',
  };
  return [id, entry];
})) as Record<ActionId, ActionDefinition>;
export function catalog() {
  return actionIds.map(id => {
    const { previewHandler: _p, executionHandler: _e, inputSchema, ...definition } = actionRegistry[id];
    return { ...definition, schema: z.toJSONSchema(inputSchema, { unrepresentable: 'any' }) };
  });
}
