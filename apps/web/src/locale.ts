export const messages = { en: {
  app: 'SplitVoice', tagline: 'The shared khata', groups: 'Groups', ledger: 'Group ledger',
  addExpense: 'Add expense', confirm: 'Confirm expense', debts: 'Who owes whom', settle: 'Settle',
  personal: 'Personal tape', explain: 'Why do I owe', backup: 'Backup', back: 'Back to ledger',
  loading: 'Opening your ledger…', createGroup: 'Create group', groupName: 'Group name',
  emptyGroups: 'Create a group to start a shared ledger.', openGroup: 'Open {name}',
  members: 'Members', memberName: 'Member name', addMember: 'Add member', selectedMember: 'Me',
  emptyLedger: 'No entries yet. Add an expense to start this ledger.', balance: 'Balance',
  balances: 'Balances in rupees', refresh: 'Refresh ledger', undo: 'Undo last expense',
  expense: 'Expense', reversal: 'Reversal', payment: 'Payment', title: 'Title', total: 'Total (₹)',
  tax: 'Tax included in total (₹)', payers: 'Paid by', payerAmount: 'Paid by {name} (₹)',
  split: 'Split type', equal: 'Equal', exact: 'Exact', percent: 'Percent', shares: 'Shares',
  exactValue: 'Share for {name} (₹)', percentValue: 'Percent for {name}', sharesValue: 'Shares for {name}',
  exclusions: 'Left out', exclude: 'Exclude {name}', preview: 'Review expense', edit: 'Edit',
  readAloud: 'Read aloud', save: 'Save', paid: 'Paid', leftOut: 'Left out', splitLabel: 'Split',
  splitCount: '{type} / {count}', paidDetail: '{name} {amount}', paidTotal: 'Total {amount}',
  none: 'None', amount: 'Amount (₹)', dateTitle: '{title} · {date}', join: '{left} / {right}',
  heuristic: 'Debt simplification uses a greedy heuristic; it may not find the fewest transfers.',
  noDebts: 'All settled. No payments are due.', transfer: '{from} pays {to}',
  settleTransfer: 'Settle {from} to {to}', payee: 'Payee UPI ID', payeeHint: 'Enter the recipient’s UPI ID before paying.',
  upi: 'Pay with UPI', qr: 'UPI payment QR', markPaid: 'Mark paid',
  settleNote: 'Opening UPI does not record a payment. Mark paid after you have paid.',
  payeeIdentity: 'Payee: {name}', exactAmount: 'Exact amount: {amount}',
  noPersonal: 'No personal entries yet.', logPersonal: 'Log personal expense',
  explanation: 'Every entry contributing to {name}’s balance.', noExplanation: 'No entries affect this member yet.',
  export: 'Export backup', importFile: 'Choose backup JSON', exportOffer: 'Export current data first',
  importWarning: 'Import replaces all current data. Nothing is merged. Export your current data first if you want to keep it.',
  confirmReplace: 'I understand this will replace all current data.', replace: 'Replace with backup',
  imported: 'Backup imported and balances verified.', exported: 'Backup exported.',
  fileReady: 'Ready to import: {name}', storageTitle: 'Device storage',
  'storage.granted': 'Persistent storage granted.',
  'storage.denied': 'Persistent storage not granted. Keep a backup of your ledger.',
  'storage.unavailable': 'Persistent storage is unavailable. Keep a backup of your ledger.',
  voices: 'Voice check: {voices}', voice: '{name} ({lang})', noVoices: 'No installed voices found.',
  noEnglishVoice: 'No English voice is installed. The read-back text is shown below.',
  speaking: 'Reading the confirmation aloud.', speechFailed: 'Read aloud could not finish. The text is shown below.',
  retry: 'Try opening the ledger again', error: 'Please check this entry.',
  'error.invalid-money': 'Enter a valid non-negative amount with at most two decimal places.',
  'error.invalid-command': 'Check the required fields and the payee UPI ID.',
  'error.payer-mismatch': 'Payer amounts must add up to the total.',
  'error.invalid-split': 'Check the split values and exclusions. Percentages must add up to 100.',
  'error.stale-version': 'This group changed in another tab. Refresh and review the entry again.',
  'error.unknown-member': 'Choose a member in this group.',
  'error.ambiguous-member': 'More than one member matches. Choose a member by name.',
  'error.nothing-to-undo': 'There is no expense to undo.',
  'error.invalid-import': 'This backup is invalid. Your current data has not changed.',
  'error.confirmation-required': 'Confirm replacement before importing.',
  'error.generic': 'The action could not finish. Your ledger is still on this device; refresh and try again.',
  requiredMembers: 'Add at least one member before entering an expense.',
  addMemberFirst: 'Add members to the group below.', currency: 'INR · Rupees',
  groupSummary: '{count} members', personalOwner: 'Personal entries for {name}',
} } as const;
export type MessageKey = keyof typeof messages.en;
export function t(key: MessageKey, params: Record<string, string | number> = {}): string {
  return messages.en[key].replace(/\{(\w+)\}/g, (_, name: string) => {
    const value = params[name];
    if (value === undefined) throw new Error(`Missing locale value: ${name}`);
    return typeof value === 'number' ? new Intl.NumberFormat('en-IN').format(value) : value;
  });
}
export function errorText(code: string): string {
  const key = `error.${code}`;
  return key in messages.en ? t(key as MessageKey) : t('error.generic');
}
