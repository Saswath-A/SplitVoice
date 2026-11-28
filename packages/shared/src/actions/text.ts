import { moneyParts } from '../presentation.js';
export const actionMessages = { en: {
  visualOnly: 'Responses are visual only. Read the confirmation below.',
  review: 'Review this action, then confirm to save it.', completed: 'Action completed.', cancelled: 'Action cancelled. Nothing was saved.',
  dryRun: 'Dry run only. No persistent data was changed.', failed: 'The action could not finish. Review the details and try again.',
  stale: 'This preview is stale. Review the action again before confirming.', confirmButton: 'Use the Confirm button for the pending action.',
  noPending: 'There is no pending action.', unsupported: 'This action is not executable in the current domain model.',
  invalid: 'The action input is invalid. Check the required parameters.', groupRequired: 'Open a group first.',
  unknownMember: 'No group member matches “{name}”. Choose a known member.', memberChoice: 'Which member is “{name}”?',
  expenseChoice: 'Choose the expense you mean.', groupChoice: 'Choose a group.',
  unknownExpense: 'No active expense matches that exact reference in this group.', crossGroup: 'That expense belongs to a different group.',
  payerRequired: 'A total change with multiple payers needs the new payer amounts.',
  participants: 'Choose each participant once.', paymentMembers: 'Choose different payer and recipient members.',
  nothingToUndo: 'There is no reversible expense or settlement in this group.',
  pairwise: 'The ledger stores net balances, not original pairwise IOUs. Ask for your balance explanation.',
  previewRequired: 'Review an expense before reading its confirmation aloud.',
  clarify: 'Describe the expense or settlement you intend to record.', settlement: 'Settlement',
  owes: 'Net amount owed by {name}: {amount}.', receives: 'Net amount owed to {name}: {amount}.', settled: 'Net balance for {name}: settled.',
  balanceList: 'Here are the net group balances.', expenseList: 'Here are the matching expenses.',
  explanation: 'These ledger entries explain the net balance.', spending: 'Spending totals use active expenses and exclude settlements.',
  reverseExpense: 'Reverse “{title}”, total {amount}?', personal: 'Record personal expense “{title}” for {amount}?',
  payment: 'Record {from} paying {to} {amount}?', reversePayment: 'Reverse {from} paying {to} {amount}?',
  paymentLink: 'Payment link ready. No settlement has been recorded.',
  heuristic: 'These suggested payments use a greedy heuristic, not original pairwise IOUs.',
  history: 'Here is the settlement history, including reversals.', backup: 'Backup ready.',
  import: 'Replace the current event log with this validated backup? Export your current data first.',
  help: 'Choose an implemented action or try one of the supported English examples.',
  language: 'This parser supports a limited English command subset. Try an example or use the form.',
  amountRequired: 'What amount was paid? Enter a complete command with the amount.',
  balanceIntent: 'Do you intend to record a settlement or correct an expense? Balances cannot be set directly.',
  reference: 'Which expense do you mean? Name it or choose an exact reference.',
  person: 'Which member do you mean? Use their name.',
  repair: 'Edit the pending expense with its new total or use the form.',
  missingEffect: 'This action requires a browser capability that is not available here.',
  ambiguousDate: 'No exact expense matches that title and recording date.',
  provenance: 'An amount in this proposal is not traceable to the input. Clarify the amount before continuing.',
  inputMoney: 'Enter a non-negative amount with at most two decimal places.',
  inputSplit: 'Check participant split values. Exact amounts must match the subtotal and percentages must add up to 100.',
  inputPayers: 'Payer amounts must add up to the expense total.',
  unknownPayment: 'Choose an active settlement in this group.',
  batchChanged: 'Part of this expense batch has changed. Review the individual expenses before reversing them.',
} } as const;
export type ActionMessageKey = keyof typeof actionMessages.en;
export function text(key: ActionMessageKey, params: Record<string, string> = {}): string {
  return actionMessages.en[key].replace(/\{(\w+)\}/g, (_, name: string) => params[name] ?? '');
}
export function currency(n: number): string {
  const p = moneyParts(n);
  return `₹${new Intl.NumberFormat('en-IN').format(p.whole)}.${p.fraction}`;
}
