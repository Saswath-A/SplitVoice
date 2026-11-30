# Web-first action foundation — audit and implementation plan

Native work is suspended by the current user instruction. Existing native files
and all uncommitted work are preserved. The protected decisions/read-back and
utterance fixture files remain unchanged. The user authorizes a deterministic
parser for this phase, overriding the older mock-only parser decision.

## Audit

The workspace has shared TypeScript/Zod domain code, a React/Vite PWA, Dexie
event persistence, and preserved Expo source. Web navigation is React screen
state in App.tsx, not URL routes. Snapshot reads pair event replay with group
versions transactionally. The database has events, groupVersions, idempotencyKeys,
modelRuns and web settings. Backups are JSON event arrays validated through
reconstructed commands and replay. Money uses integer paise and largest
remainder; no financial arithmetic is needed in the new parser or UI.

Existing commands: CreateGroup, AddMember, AddNickname, CreateExpense,
EditExpense, DeleteExpense, Undo, CommitDraft, MarkPaid, LogPersonal. Expense
edits append reversal/replacement events. Undo currently targets drafts or
expenses, not settlements. There is no action registry, parser, history panel,
semantic search, settlement reversal, multi-command batch, or diagnostics UI.
There is no authoritative pairwise debt attribution: greedy suggestions must
be labelled as a heuristic and not silently presented as original IOUs.

The initial baseline was attempted before edits. It failed because pnpm's
external cache preflight failed and the vitest executable link was missing.
Restore locked web/shared dependencies only and rerun the existing checks.
After restoring only locked web/shared packages from cache, the baseline passed:
51 shared tests, 2 web tests, active-package typechecking, and the web PWA build.
pnpm's offline lockfile metadata check could not inspect an unused Expo entry;
the restored web/shared executables ran successfully without native installation.
Final results will be recorded in the phase note.

## Implementation sequence

1. Restore root web dev/build/preview/test/typecheck workflows and document the
   native suspension. Keep the existing DB name, tables and backup array format.
2. Add backward-compatible core batch commands and settlement reversal/edit
   events. Keep legacy Undo semantics; action-level undo can reverse a payment.
   Validate new history through the same import validator. Test atomic batches.
3. Build the complete typed registry with Zod inputs, policy/context metadata,
   examples, preview/execution handlers and explicit disabled pending entries.
   Core expense/split/query/settlement operations use the existing handler.
4. Add a session-scoped action pipeline: context resolution, validation, engine
   preview, explicit confirmation, version-checked persistence and typed result.
   Persist no parser-generated identifier and allow no direct DB/code access.
5. Add English rule parsing plus mock and future-provider interfaces. Resolve
   exact names/aliases and exact expense/date references; use choices for ties.
   Add a multilingual evaluation dataset with unsupported future cases marked.
6. Integrate a ruled command/activity panel, preview/diff/clarification/undo,
   help, and explicitly enabled diagnostics. Route existing forms through the
   same action handlers without adding a chatbot layout or microphone.
7. Test registry/schema/pipeline/parser safety with fake-indexeddb, acceptance
   flow, old backups, multi-expense rollback, and existing manual flows. Run
   active root tests/typecheck/build and browser tests using an existing browser.
   Capture/review at 390x844 and 360x800; report actual verification limits.

Actions whose semantics need new domain concepts (archival, deleting members,
expense date/category, personal edits/reversals, restoration lineage) remain
listed but disabled. Analytics depending on missing categories are disabled.
No live AI, paid provider, recording, native development, or mobile installation.


## Completion

Implemented and checked. See apps/web/PHASE-WEB-ACTIONS.md for the actual results,
file list, unsupported dependencies, browser timeout/recheck history and remaining
verification limits. Native work remains suspended. No next phase was started.
