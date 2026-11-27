# SplitVoice
Splitwise-style expense app. Plain code does all money maths. AI is a later
plug-in that only proposes commands.

## Environment
Linux, Node v26.7.0, pnpm 11.28.4, Docker 29.8.2. My shell is fish, so
package.json scripts and README commands must be POSIX sh.

## Architecture (local-first)
- packages/shared: zod schemas, money engine, command handlers, gateway, templates
- apps/web: React + Vite PWA. Command handlers run in the browser.
- tests/e2e: Playwright
- apps/proxy: added only in Phase D (local key-holding proxy for AI calls)
- All data lives in IndexedDB (Dexie). No server and no Hono until Phase D.

## Read before coding
docs/DECISIONS.md, docs/COMMANDS.md, docs/DESIGN.md, docs/APP.md
Skills are in .agents/skills: money-rules, command-gateway, ui-rules,
local-first-storage.

## Working rules
- Work in phases, one branch per phase.
- After each phase: run all tests, then write a note: what works, what doesn't,
  what is untested.
- Do not add features outside the docs. Mark guesses as TODO(assumption).
- Never edit docs/DECISIONS.md or tests/fixtures/utterances.json.
- When fixing a bug, change only what is needed. Show a diff, not a rewrite.

## Phases (one branch each)
A:  packages/shared only. Zod schemas, money engine, command handlers, drafts,
    undo, projections, EventStore interface with an in-memory implementation.
    No Dexie, no UI.
B:  Dexie EventStore, per-group version check, idempotency, replay,
    export/import logic and tests. No UI.
C1: apps/web PWA. Splitwise-style screens per docs/APP.md except the utterance
    box and mic. Includes the Backup screen, persistent-storage request, settle
    with UPI link and QR, personal tape, explain.
C2: docs/GATEWAY.md: utterance box, mic, gateway pipeline, fake adapters,
    models.json, dev drawer, pnpm eval.
D:  apps/proxy and real STT/LLM adapters.

## i18n rules
- Every user-facing string goes through the locale key map. No sentence is built
  by joining English fragments in code.
- Each read-back template is a complete clause with placeholders. Other
  languages put the verb in different places, so word-by-word assembly breaks.
- Money and number formatting go through Intl with the locale. Speech strings
  are derived per locale.
- The chosen language is a stored setting, defaulting to en.
- Do not read or implement anything in docs/future/.
