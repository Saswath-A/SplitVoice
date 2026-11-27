# Phase B completion note

## What works

Implemented on `phase-b`: Dexie EventStore with `events`, `groupVersions`,
`idempotencyKeys`, and a reserved `modelRuns` schema. The append-only event log
remains the source of truth; replay rebuilds state and deletions retain reversal
entries. A write checks the expected group version and persisted command key
inside the same transaction as event insertion and metadata updates. Retrying
an accepted command returns its original batch without a new append or version
increment. Independent connections cannot both write against the same version.

Export serializes the event log as JSON. Replace-only import requires explicit
confirmation, validates strict schemas, reconstructs command batches through
the existing handler, verifies engine-calculated shares/deltas and zero-sum
balances, then replaces data in one transaction. Group versions and dedupe
records are rebuilt from the log. Invalid input leaves all four tables intact;
injected storage failures roll back both writes and replacements.

Validation from the workspace root:

```sh
pnpm test
pnpm typecheck
```

Both passed: 48 tests across two files, including all 23 unchanged Phase A
tests. One shared contract suite runs against the in-memory and Dexie stores.
Coverage includes dinner golden balances, replay, export/wipe/import,
replace-only confirmation, malformed/tampered imports, draft/edit batches,
idempotency, per-group versions, and append order. Dexie tests use
fake-indexeddb for close/reopen persistence, two-connection stale writes and
simultaneous retries, rollback, and preservation of every table on invalid input.

## Phase A compatibility

Before editing, the async requirement and expected-version API were explained.
The EventStore interface now allows synchronous results or promises and adds
version/export/import methods. In-memory methods remain synchronous and retain
omitted-version compatibility; supplied expected versions are checked. Dexie
requires an expected version for existing-group writes. Group creation starts
at version 1, and every accepted group command increments once even when it
produces multiple events. Personal entries have no group version but remain
transactional and idempotent. Money algorithms, command handlers, projections,
read-back output, and the original Phase A tests were not changed.

## What does not work

No known failures in the Phase B checks. UI, persistent-storage permission
requests, browser backup dialogs, utterance adapters, and server/proxy work
remain in their documented later phases. `modelRuns` has schema only.

## What is untested

Real browser IndexedDB implementations, browser multi-tab lifecycle behavior,
quota exhaustion and eviction, and large-log performance have not been tested.
The concurrency tests use independent Dexie connections under fake-indexeddb.
Validation used Node v26.10.0 and pnpm 11.28.4; Node v26.7.0 was not separately
tested. C1 must offer an export before obtaining confirmation to replace data.

Implementation and documentation changes are under `packages/shared`, plus the
workspace lockfile for the added dependencies. No UI or server was added;
`docs/DECISIONS.md` and `tests/fixtures/utterances.json` were not edited.
