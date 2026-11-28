Every command carries: source (ui | voice | ai), actor, idempotencyKey.
CreateGroup {name}
AddMember {groupId, name}
AddNickname {memberId, nickname}
CreateExpense {title, total, payers[{member, amount}], sharedBy[], excluded[],
               split (equal | exact | percent | shares), tax?}
EditExpense {expenseId, changes}
DeleteExpense {expenseId}            -> makes a reversal
Undo {}
MarkPaid {from, to, amount}
LogPersonal {title, amount}
Drafts: CreateExpense from voice/ai creates a DRAFT. CommitDraft is a separate
command that only source=ui may issue.


## Web action foundation extensions

The original commands remain valid. The web action layer additionally uses:

- RenameGroup: groupId, name; appends GroupRenamed.
- RenameMember: groupId, memberId, name; appends MemberRenamed.
- ReversePayment: groupId, paymentEventId; UI confirmation only; appends PaymentReversed.
- EditPayment: groupId, paymentEventId, from, to, amount; UI confirmation only;
  appends PaymentReversed followed by PaymentRecorded.
- Batch: groupId and 1–10 single commands with the same actor/source/group.
  Allowed children are CreateExpense, EditExpense, DeleteExpense, MarkPaid,
  ReversePayment, EditPayment and AddMember. Child keys are derived from the
  root key; events retain the root idempotency key plus batchIndex. Validate
  every child, then persist all events atomically with one group version.

These are additive engine commands. The public action registry, scopes,
confirmation policies and disabled domain dependencies are in ACTIONS.md.
Legacy Undo retains its draft/expense behavior; action-level undo can explicitly
reverse a settlement. No SET_BALANCE operation exists.
