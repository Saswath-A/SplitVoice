# Shared domain — Phases A and B

Run from the repository root:

```sh
pnpm install
pnpm test
pnpm typecheck
```

`src/index.ts` exports the schemas, money engine, event reducer, projections,
command-handler factory, in-memory and Dexie EventStores, and locale-keyed
read-back. IndexedDB is required only when using the Dexie store. There is no
UI, server, or application network traffic.

Commands use a flat `type` discriminator and the envelope in `docs/COMMANDS.md`.
`createCommandHandler({now, id})` injects the clock and a key-based ID generator.
Given the same state, command, and deterministic dependencies, the handler
returns the same events or a structured rejection without changing state.
`deterministicRuntime` provides fixed time and IDs derived from command keys.
Production callers must supply an appropriate clock and collision-free IDs.

The in-memory store validates and deduplicates a command before handling it,
appends successful event batches atomically, and returns copies. A duplicate
key returns the original batch without a second append. Rejections save
nothing. Rebuilding a store from its event log preserves deduplication.
Keys identify commands globally and must not be reused for different commands.

## Phase B storage API

`DexieEventStore(databaseName, handler)` implements `EventStore` asynchronously.
Call `await store.read()` and replay the resulting events to rebuild state.
`store.close()` closes its connection; opening another store with the same
database name preserves events and metadata. The tables are `events`,
`groupVersions`, `idempotencyKeys`, and `modelRuns` (schema reserved for C2).
Event sequence numbers preserve append order independently of IDs/timestamps.

For an existing group, read `await store.version(groupId)` with the state used
to prepare a command, then pass that version to
`await store.execute(command, {expectedVersion})`. Do not fetch a fresh version
just to retry an old edit: refresh the state and review the command first.
The command envelope is unchanged. Group creation starts at version 1; each
successful group command increments once, including multi-event edits and draft
commits. Unknown groups return version 0. Personal entries have no group version.
TODO(assumption): Personal entries need no optimistic version; deduplication
still runs in the same write transaction.

The EventStore interface permits either synchronous results or promises.
The in-memory store retains its synchronous Phase A calls and allows omitted
write options for compatibility; supplied versions are checked. Dexie requires
an expected version for writes to existing groups. Both stores check a duplicate
key first and return the original batch without advancing versions. Rejections
reserve no key. Dexie commits events, version, and deduplication record in one
transaction, so competing connections cannot both write against one version.

`await store.exportJson()` exports only the event log as a JSON array.
Before replacing data, offer this export to the user and obtain confirmation.
Then call `await store.importJson(json, {confirmReplace: true})`. Without
confirmation it returns `confirmation-required`. Imports validate strict event
schemas, command batches, references, UI-only commits, recalculated money, and
zero-sum balances before any replacement. Invalid input returns `invalid-import`
and leaves all data intact. Valid import replaces rather than merges, rebuilding
group versions and deduplication from the log. It clears old model runs because
they are not part of the imported log. Storage failures reject the promise and
roll back the entire replacement. Object-key ordering in JSON is not significant.

Validation uses the same contract suite for both stores, with fake-indexeddb
for Dexie and independent connections for race tests. Browser storage quotas,
eviction, and actual multi-tab/browser lifecycle behavior remain untested.

Balances, ledger, personal entries, and draft history are replayable projections.
Financial balances include committed expenses, reversals, and payments only.
`explain` returns the ledger contributions behind a member's balance.
Debt simplification is a greedy heuristic, not a guarantee of the fewest
possible transfers.

## Representation assumptions

- TODO(assumption): `values` maps member references to exact paise, integer
  percentage basis points (10000 = 100%), or integer share weights. Non-equal
  splits use `sharedBy` when supplied; otherwise they use all non-excluded
  members. Equal splits always use every non-excluded group member.
- TODO(assumption): `items` contains pre-tax per-member totals in paise. When
  supplied, items determine the base allocation; their sum plus the separate
  `tax`, `service`, and `tip` paise amounts must equal `total`. Without items,
  split the pre-charge total first. Each charge is allocated independently
  in proportion to the base allocation, with member-order remainder ties.
- TODO(assumption): Commands that need group context accept optional `groupId`.
  Otherwise infer it from the expense, the actor's sole group, or the sole
  existing group; reject unresolved group context. The actor's member ID is
  the selected member for “me”.
- TODO(assumption): One draft may be open per group. Edit it via `EditExpense`
  with its expense ID. Undoing its creation closes it. Editing a committed
  expense appends a reversal and a replacement expense; a subsequent undo
  reverses the latest unreversed committed expense.
- TODO(assumption): Unequal allocations use per-member read-back clauses,
  since `docs/READBACK.md` defines the equal-share golden case only.
- TODO(assumption): Editing/deleting committed expenses and recording payments
  require `source=ui`; voice/AI may create and update drafts. Language-setting
  persistence belongs to later storage/UI phases; shared rendering defaults to
  English and accepts an explicit locale registry.

All money inputs and outputs are safe integer paise. Allocation uses BigInt
intermediates; unrepresentable amounts or accumulated balances are rejected.
Display and speech formatting keep paise out of floating point arithmetic.
Read-back clauses are locale-keyed and return `{text, speech}`. The `en`
templates follow `docs/READBACK.md`; speech removes numeric grouping and uses
the locale's currency wording. Browser speech playback belongs to C1/C2.
