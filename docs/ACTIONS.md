# Web action catalog

The canonical executable registry is packages/shared/src/actions/registry.ts.
Every identifier below has a strict Zod input schema, required/optional
parameters, context requirements, read/mutation classification, confirmation
policy, preview/execution handlers, structured errors, examples where a grammar
exists, undo metadata and status. catalog() also exports JSON schemas for the
opt-in developer drawer. Action is a discriminated TypeScript union; actionSchema
validates it at runtime. Unsupported/pending definitions cannot execute.

## Status and scope

Implemented means callable through ActionSession with structured input. It does
not mean the English parser supports every phrasing or every action. Rule
examples in the registry identify the supported grammar subset. Normal action
help offers examples for those grammars; diagnostics allows safe payload dry runs.

| Action | Status | Dependency or scope |
| --- | --- | --- |
| `CREATE_GROUP` | Implemented |  |
| `RENAME_GROUP` | Implemented |  |
| `SWITCH_GROUP` | Implemented |  |
| `ARCHIVE_GROUP` | Pending | The event model has no archival state or visibility rules. |
| `RESTORE_GROUP` | Pending | Requires archival state and a restore policy. |
| `LIST_GROUPS` | Implemented |  |
| `ADD_MEMBER` | Implemented |  |
| `ADD_MEMBERS` | Implemented |  |
| `RENAME_MEMBER` | Implemented |  |
| `REMOVE_MEMBER` | Pending | Requires historical membership and outstanding-debt removal rules. |
| `LIST_MEMBERS` | Implemented |  |
| `SET_CURRENT_USER` | Implemented |  |
| `CREATE_EXPENSE` | Implemented |  |
| `CREATE_MULTIPLE_EXPENSES` | Implemented |  |
| `UPDATE_EXPENSE` | Implemented |  |
| `REVERSE_EXPENSE` | Implemented |  |
| `RESTORE_EXPENSE` | Pending | Requires explicit restoration lineage; reversing a reversal is not currently defined. |
| `CHANGE_PAYER` | Implemented |  |
| `SET_MULTIPLE_PAYERS` | Implemented |  |
| `CHANGE_DESCRIPTION` | Implemented |  |
| `CHANGE_EXPENSE_DATE` | Implemented | Optional occurrence date; old records fall back to recording date. |
| `CHANGE_CATEGORY` | Pending | The expense schema has no category field. |
| `CHANGE_TAX` | Implemented |  |
| `GET_EXPENSE_DETAILS` | Implemented |  |
| `LIST_EXPENSES` | Implemented |  |
| `SEARCH_EXPENSES` | Implemented |  |
| `SET_EQUAL_SPLIT` | Implemented |  |
| `SET_EXACT_SPLIT` | Implemented |  |
| `SET_PERCENTAGE_SPLIT` | Implemented |  |
| `SET_SHARE_SPLIT` | Implemented |  |
| `EXCLUDE_MEMBER` | Implemented |  |
| `INCLUDE_MEMBER` | Implemented |  |
| `SET_PARTICIPANTS` | Implemented |  |
| `GET_SPLIT_DETAILS` | Implemented |  |
| `GET_MY_BALANCE` | Implemented |  |
| `GET_MEMBER_BALANCE` | Implemented |  |
| `GET_PAIRWISE_BALANCE` | Pending | Net group balances do not uniquely establish original pairwise IOUs. Use clearly labelled settlement suggestions. |
| `GET_GROUP_BALANCES` | Implemented |  |
| `EXPLAIN_BALANCE` | Implemented | Net ledger explanation; counterparty-specific claims are unavailable. |
| `RECORD_SETTLEMENT` | Implemented |  |
| `UPDATE_SETTLEMENT` | Implemented |  |
| `REVERSE_SETTLEMENT` | Implemented |  |
| `SUGGEST_SETTLEMENTS` | Implemented |  |
| `GET_SETTLEMENT_HISTORY` | Implemented |  |
| `GENERATE_PAYMENT_LINK` | Implemented |  |
| `GENERATE_PAYMENT_QR` | Implemented | Shared exact UPI URI; web renders QR from the same URI. Does not record a payment. |
| `ADD_PERSONAL_EXPENSE` | Implemented |  |
| `UPDATE_PERSONAL_EXPENSE` | Pending | Personal entries have no edit/reversal command or projection. |
| `REVERSE_PERSONAL_EXPENSE` | Pending | Requires a personal-entry reversal event and projection. |
| `GET_TOTAL_SPENDING` | Implemented | Current-group active total, current member share and separate personal total; no category/date aggregation. |
| `GET_CATEGORY_SPENDING` | Pending | Requires a persisted category field and category projection. |
| `GET_GROUP_SPENDING` | Implemented | Current-group active total, current member share and separate personal total; no category/date aggregation. |
| `GET_SPENDING_SUMMARY` | Implemented | Current-group active total, current member share and separate personal total; no category/date aggregation. |
| `UNDO_LAST_ACTION` | Implemented | Reverses the selected actor’s latest active expense/settlement, or pinned batch; open draft keeps legacy draft undo. |
| `CONFIRM_ACTION` | Implemented | Explicit confirmation button calls session.confirm(token); local typed confirm confirms the specific current token. |
| `CANCEL_ACTION` | Implemented |  |
| `MODIFY_PENDING_ACTION` | Implemented | Pending create/update expense fields only; other edits request the form. |
| `CLARIFY` | Implemented |  |
| `READ_ALOUD` | Pending | Disabled: all responses are visual. |
| `NAVIGATE` | Implemented |  |
| `EXPORT_BACKUP` | Implemented |  |
| `IMPORT_BACKUP` | Implemented |  |
| `HELP` | Implemented |  |
| `UNSUPPORTED` | Unsupported | Explicit rejection, never a simulated execution. |

## Pipeline and storage

Input -> adapter -> minimal context -> strict schema -> exact entity resolution
-> engine preview -> explicit confirmation when required -> EventStore transaction
-> replay -> UI refresh -> structured response. Manual expense forms use the
same session and action handler. No action writes balances directly.

Financial mutations, reversals, personal logging and restore require confirmation.
Metadata creation/renaming, context changes and validated read-only queries can
run immediately. A preview is held privately and cloned for display. Saving uses
its original command identifier, expected group version and group-log snapshot. A stale write is
rejected in the existing Dexie transaction, including replacement imports with an equal version count. Keys are persisted/deduped atomically.
Backup restore additionally compares the complete captured log inside replacement.

CREATE_MULTIPLE_EXPENSES and ADD_MEMBERS are bounded to 10 operations, validate
all children against projected state and persist one batch, one version and one
idempotency key. Any child failure writes nothing. Batch children cannot cross
groups. Export/import semantically reconstructs and verifies each child.

Expense modification appends the existing reversal and a new committed expense.
New payment edit/reverse commands append PaymentReversed and (for edits) a new
PaymentRecorded; history is retained. RenameGroup and RenameMember append metadata
events. No database schema migration is required. Existing old event logs import;
older app versions will need the new event vocabulary before importing logs that
contain these new operations. Native source is preserved and suspended.

Legacy Phase A commands and rounding are unchanged. The new action-level undo
can reverse settlements as explicitly requested; the old core Undo continues
its documented draft/last-expense behavior. Expense edit undo is another edit;
settlement edit undo restores its original participants/amount as another edit.
Batch undo is pinned to its root command and reverses its active expenses together.
Reversals themselves are permanent; generic restore remains pending.

## English parser capabilities

Supported anchored grammars include group creation/switching, member addition,
identity selection, list groups/members, paid-amount-for-title (one or several
payers), optional everyone/named participants, settlement repayment, total
correction by exact title or explicit recent reference, equal split/participants,
member inclusion/exclusion, net balances, explanations, expense search, previous
calendar-week listing, settlement history/suggestions, cancellation, help and undo.
Use decimal digits with at most two fractional places; unsupported/invalid amounts
request clarification. No fuzzy title match chooses a transaction. Duplicate exact
names/aliases or titles produce selectable options. Dates use occurrence dates when present, otherwise local recording dates.

Me/I resolve to the selected member. Everyone means the active group's member
list. Both of us and gender pronouns need a single explicit recent member, otherwise
they clarify. It/that/the previous expense use an explicit session expense reference;
yesterday's dinner uses exact title plus occurrence/local recording date across the full log.
Changing a multiple-payer total requires explicit replacement payer allocations.
"Reduce Rahul's balance by 200" asks settlement versus expense correction.
Pairwise IOUs are not inferred from net balances or greedy settlement suggestions.

Command history and recent/pending context are memory-only, scoped to group and
identity; financial data and selected identity persist in IndexedDB. Switching
group/identity clears conversational context. Configured AI commands send minimal context and transcripts through the local proxy; manual/rule commands stay local.

Tamil, Tanglish, Hindi and Hinglish examples are stored in
packages/shared/test/natural-language-evaluation.json as future-ai cases. pnpm eval
executes only English rule assertions and reports the number skipped. No future
language example is counted as a passing parser result.


Normal web parser runs also persist local diagnostics in modelRuns (input, raw
structured output, accepted proposals, rejected issues, latency and adapter ID).
These are proposals, not a record of confirmed financial execution. Rejected or
ambiguous input appends no financial events. Dry-run/mock inspection never writes
this table. Backups remain the financial event array; they do not export parser
transcripts, device settings or audio. If diagnostic logging fails, the actual
action result is retained and the session trace records runStorageError.

## Voice plans

See [VOICE.md](VOICE.md) for wire rupee strings, provider-derived schemas, fuzzy
selection, occurrence dates, secure proxy settings and atomic cross-group
workflows. Voice plans default to explicit confirmation even for metadata changes.
Only a configured low-risk single CREATE_EXPENSE in the active group can use
immediate-save mode. IMPORT_BACKUP and confirmation/cancellation are local
controls, never model-supplied backup content or arbitrary confirmation tokens.
Payment links are previews; users explicitly open them and separately record
settlements. No payment success is inferred.
