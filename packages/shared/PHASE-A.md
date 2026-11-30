# Phase A completion note

## What works

Implemented `packages/shared` on branch `phase-a`: strict Zod command schemas,
deterministic injected clock/IDs, pure handlers and event reduction, integer
money allocation, drafts, undo and reversals, and balance/ledger/explain
projections. Multiple payers, exclusions, item-proportional charges, all four
split modes, ordered largest remainders, and greedy debt simplification are
covered. The in-memory EventStore deduplicates by command key and supports
reconstruction from its log. Locale-keyed English read-back returns separate
display and speech strings.

Validation: `pnpm --dir packages/shared check` passed TypeScript checking and
all 23 Vitest tests. The suite includes fast-check properties for allocation
totals, zero-sum balances, payer totals and rejection, charge allocation, and
debt settlement. It also covers dinner balances `(70000, 10000, -80000, 0)`,
idempotency, exclusions, nickname clarification, draft commitment restrictions,
undo, edits/deletes, replay equivalence, exact documented golden text/speech,
pseudo-locale coverage, and safe-integer overflow rejection.

## What does not work

No known failures in the Phase A checks. Dexie, persistence, UI, utterance
adapters, and proxy integrations remain in their later phases. Wire-format
assumptions are marked in the package README and relevant source locations.

## What is untested

Browser/IndexedDB transactions, concurrent tabs, backup import/export,
screenshots, speechSynthesis voices, STT/LLM adapters, and non-English output
are outside Phase A and have not been tested. Validation ran on the available
Node v26.10.0 and pnpm 11.28.4; Node v26.7.0 was not separately tested.

Only files under `packages/shared` were added. Existing documentation and
utterance fixtures were not changed.
