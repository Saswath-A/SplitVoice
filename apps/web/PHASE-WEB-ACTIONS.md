# Web-first action foundation — phase note

Branch: phase-web-actions. Native development is suspended. Existing mobile
source, shared/core export and storage-contract extraction were already
uncommitted at the start and were preserved, along with the existing lockfile
changes. No native source or mobile dependency was added/removed in this work.
Protected docs/DECISIONS.md, docs/READBACK.md and tests/fixtures/ are unchanged.

## What works

- Root dev/build/preview/test/typecheck select web/shared. IndexedDB, the existing
  database name/settings, append-only event array backups and khata fonts/design
  are retained. Storage permission no longer blocks opening the ledger.
- A canonical catalog contains 64 actions: 53 implemented within their documented
  input scope, 10 disabled pending dependencies and one explicit UNSUPPORTED action.
  Zod runtime schemas and a discriminated union define inputs. Active-group requirements are enforced before queries or mutations. Registry metadata
  includes categories, context/parameters, confirmation/undo policy, examples,
  validation, preview/execution handlers, error behavior and JSON schemas.
- All financial previews and calculations call the existing deterministic engine.
  Manual expense/group/member/settlement/personal/undo/backup flows use ActionSession;
  group and identity selection also route through actions. Payment URI formatting
  remains the same shared helper. No duplicate financial calculation engine exists.
- Strict resolution accepts exact member IDs/names/aliases and exact expense title,
  ID or title/local recording-date references. Ties show selectable options.
  Context and pending actions clear on group/identity changes. Current-user and
  explicit recent references, pending total edits and named settlement undo work.
- Financial mutations, reversals, personal logging and restore require confirmation.
  Previews are cloned for UI; private commands keep their idempotency key, version
  and group-log snapshot. Stale writes are rejected inside the existing transaction,
  including a backup replacement whose group version happens to stay equal.
- Batch expense/member operations validate all children before a single atomic
  save/version increment. Batch undo is pinned to its own key. Expense edits keep
  reversal/replacement history; settlement edits/reversals append new events.
  Import validates new events/batches as well as the old event vocabulary.
- English command input, structured before/after previews, payer/share summaries,
  balance changes, clarification, confirm/edit/cancel, undo, activity and action
  discovery integrate into the ruled khata. The command read-back stays visible
  after Read aloud, including the missing-English-voice case.
- Explicit ?dev=1 diagnostics provides the complete catalog, JSON schemas, parser
  choice, raw input, parsed/resolved action, validation, preview/result/timing/errors.
  Its independent rule/mock/structured sessions are dry-run only, without DB writes.
  Normal parser runs use the existing modelRuns table for local diagnostics.
- RuleBasedParser supports the documented bounded English grammars. MockParser
  is development JSON only and forced to dry run. Future AI, speech recognition
  and TTS interfaces exist; external money provenance is checked before preview.

## What does not work or remains intentionally unavailable

Disabled actions: ARCHIVE_GROUP, RESTORE_GROUP, REMOVE_MEMBER, RESTORE_EXPENSE,
CHANGE_EXPENSE_DATE, CHANGE_CATEGORY, GET_PAIRWISE_BALANCE,
UPDATE_PERSONAL_EXPENSE, REVERSE_PERSONAL_EXPENSE, GET_CATEGORY_SPENDING.
Their precise domain dependencies are listed in docs/ACTIONS.md and the registry.
No unsupported action reports a fabricated successful execution.

Scoped implementations: READ_ALOUD reads a pending expense creation; pending
modification supports expense create/update fields; typed CONFIRM requests the
explicit button rather than committing; EXPLAIN_BALANCE explains net ledger
entries, not unique pairwise IOUs; spending summaries report current-group active
expenses/member share and a separate personal total, without categories/periods.
Some implemented actions are structured-input only and have no English grammar.

No unrestricted natural-language understanding, supported multilingual UI/parser,
real AI provider, API credentials, microphone recording, server/proxy, native APK
or resumed Expo work. Tamil/Tanglish/Hindi/Hinglish dataset entries are future
provider cases and are skipped, never counted as successful understanding.

## Compatibility and known limits

The original core Undo keeps draft/last-expense semantics. The manual Undo last
expense button still targets an expense; command-level undo additionally supports
settlements. Changes to the shared domain are additive commands/events. Import
accepts existing backups. Old released clients need the new event vocabulary to
import backups containing new batch/rename/payment-reversal operations.

Search dates are recording dates in the local timezone. Expense edits create a
new recording timestamp; there is no separately editable occurrence date.
Conversational history is memory-only; financial records/identity persist.
Parser diagnostics are local metadata, not confirmed expense records, and are
not included in financial event-log backups. Failed diagnostic logging is exposed
in trace.runStorageError without misreporting an already completed action.

The production JS chunk is about 545 kB (165 kB gzip), producing Vite's >500 kB
warning. No code splitting was added during this foundation work.

## Files created

- README.md; docs/WEB-ACTIONS-PLAN.md; docs/ACTIONS.md; docs/ACTION-PROVIDERS.md.
- packages/shared/src/actions/: schemas.ts, types.ts, registry.ts, handlers.ts,
  session.ts, parser.ts, provenance.ts, text.ts, catalog-locale.ts.
- packages/shared/test/actions.test.ts, evaluation.test.ts,
  natural-language-evaluation.json.
- apps/web/src/CommandPanel.tsx; tests/e2e/actions.spec.ts; this phase note.

## Files modified by this work

- Root package.json and PLAN.md (preserving earlier mobile planning).
- Shared package.json, src/index.ts, schemas.ts, domain.ts, event-log.ts,
  dexie-store.ts. The existing money engine/read-back implementation is unchanged. The existing no-default expense patch schema is exported and reused by actions, so omitted tax/exclusions are preserved rather than receiving creation defaults.
- apps/web/README.md, playwright.config.ts, src/App.tsx, data.ts, locale.ts, style.css.
- docs/COMMANDS.md; tests/e2e/c1.spec.ts (accept explicit mutation confirmations and wait for file-ready UI).

Pre-existing mobile files, pnpm-lock.yaml, src/core.ts, the event-store contract
extraction and its existing test refactor are not new work from this phase.

## Verification

- Root pnpm test: 90 shared + 2 web tests passed, 4 future-language cases skipped.
  Final run used --testTimeout=20000 for this host's slow filesystem/cold startup;
  standard-timeout root runs also passed before the final context guard.
- Root pnpm typecheck: passed. Production build and English eval passed;
  eval executes 16 English commands plus a coverage assertion, skips 4 future cases.
- 360x800 Playwright project: passed, no failed tests (one existing C1 interaction
  flow is intentionally specified at 390x844 and skipped at this size).
- 390x844: five final-build scenarios passed. The full acceptance scenario hit
  the host timeout during a slow backup upload. After explicit file-ready waits,
  buffer upload and a cold-browser time allowance, its targeted rerun passed
  (durable JSON report: /tmp/splitvoice-web-390-recheck.json, unexpected=0).
  No financial assertions were removed or bypassed.
- Screenshots of all 10 C1 screen states at both sizes, plus command change and
  clarification captures, were saved under apps/web/test-results and visually
  reviewed against docs/DESIGN.md. Automated checks found no overflow, undersized
  controls, gradients, blur or extra shadows. Palette/type/rules/QR presentation
  were reviewed in the saved screen sheets.
- git diff --check passed. Protected documents/fixtures have no diff. The first
  combined browser run ended with signal 143 after six 390x844 passes, so viewport
  runs and the targeted recheck were completed separately with retained artifacts.
- Commands in this sandbox use --config.verifyDepsBeforeRun=false to avoid the
  optional external pnpm cache preflight; this does not change test assertions or
  dependency versions. No browser download or native validation was attempted.

The final production build passed (545.52 kB JS / 165.23 kB gzip, PWA generated).
The final four browser regressions passed: active-group requirements and partial
expense edits preserving tax/exclusions, each at 390x844 and 360x800. Durable
report: /tmp/splitvoice-web-final-regressions.json (expected=4, unexpected=0).

Across viewport runs and targeted final checks, all 15 applicable browser
scenarios passed; the one original C1 full interaction scenario remains intentionally
skipped at 360x800 because it is specified at 390x844. The timed-out earlier
390x844 acceptance attempt is retained as diagnostic history, not counted as a
passing run. Its corrected targeted rerun passed with every financial assertion.
No single uninterrupted combined run is claimed.

Completion gate: root tests/typecheck/build, English eval, applicable browser
scenarios, screenshot review, protected-file review and this phase note completed.

Untested by these checks: physical mobile browsers/devices, Chromium/WebKit,
real installed-voice playback, actual UPI-app/payment handoff, and future providers.
The tests validate the exact UPI URI/QR and explicit record-paid boundary, not
whether an external payment was made.

## Run

From the workspace root:

```sh
pnpm dev
pnpm test
pnpm typecheck
pnpm build
pnpm eval
```

Open http://127.0.0.1:5173. For browser verification with the existing Firefox,
run after pnpm build, one viewport per invocation if the host terminates long runs:

```sh
env PW_PORT=5183 PW_SKIP_BUILD=1 PW_BROWSER=firefox PW_EXECUTABLE_PATH=/home/dragn/.cache/ms-playwright/firefox-1538/firefox/firefox pnpm test:e2e --project=390x844 --output=test-results/390x844
env PW_PORT=5183 PW_SKIP_BUILD=1 PW_BROWSER=firefox PW_EXECUTABLE_PATH=/home/dragn/.cache/ms-playwright/firefox-1538/firefox/firefox pnpm test:e2e --project=360x800 --output=test-results/360x800
```

Use an installed compatible browser path on another machine. These commands
never download browsers. ?dev=1 explicitly enables the diagnostic drawer.
