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
