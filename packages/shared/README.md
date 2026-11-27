# Shared domain — Phase A

Run from the repository root:

```sh
pnpm --dir packages/shared install
pnpm --dir packages/shared check
```

`src/index.ts` exports the schemas, money engine, event reducer, projections,
command-handler factory, in-memory EventStore, and locale-keyed read-back.
No browser, server, network, or persistent-storage code is required.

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
