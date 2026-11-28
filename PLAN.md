# SplitVoice implementation plan

## Scope and constraints

Build the local-first expense app described in `docs/DECISIONS.md`,
`docs/COMMANDS.md`, `docs/DESIGN.md`, `docs/APP.md`, and `docs/GATEWAY.md`,
following the A, B, C1, C2, D phases in `AGENTS.md`.
Plain code owns all money calculations and command validation. AI is a later
plug-in that proposes commands.

- Use `packages/shared` for Zod schemas, the money engine, command handlers,
  the gateway, and templates; use React and Vite for `apps/web` and Playwright
  for `tests/e2e`.
- Keep all saved data in device-local IndexedDB through Dexie. No hosted
  server, accounts, Hono, or proxy before Phase D.
- Use one branch per phase. Read the applicable project skills before coding:
  `money-rules`, `command-gateway`, `local-first-storage`, and `ui-rules`.
- Keep package scripts and documented shell commands POSIX sh compatible.
- Never edit `docs/DECISIONS.md` or `tests/fixtures/utterances.json`.
- Keep implementation within the documented features. Label unresolved guesses
  `TODO(assumption)` and keep bug fixes narrowly scoped with a reviewable diff.

## Phase A — Shared domain and in-memory event store

1. Work in `packages/shared` only. Establish the test setup and an EventStore
   interface with an in-memory implementation. No Dexie or UI in this phase.
2. Define command and event schemas, including `source` (`ui`, `voice`, `ai`),
   `actor`, and `idempotencyKey` on every command. Implement deterministic
   command validation; persistent idempotency handling belongs to Phase B.
3. Implement INR arithmetic in whole paise, equal/exact/percent/shares splits,
   and largest-remainder allocation. Resolve remainder ties in member-list
   order. Equal splits include all group members except exclusions.
4. Allocate tax, service charge, and tip in proportion to each person's pre-tax
   item total. Reject payer amounts that do not sum to the total.
5. Implement the documented commands for groups, members, nicknames, expenses,
   edits, reversals, undo, payments, and personal entries. Resolve “me” to the
   selected member and request clarification for ambiguous nicknames.
6. Make voice/AI expense creation produce drafts. Require a separate
   `CommitDraft` command with `source=ui`. Undo the last draft change when a
   draft is open; otherwise reverse the last committed expense.
7. Derive balances and greedy debt simplification deterministically. Keep
   explanations and confirmation data tied to the same calculations.
8. Add English-only read-back templates (`locale=en`), keyed by locale and
   driven by `docs/READBACK.md`. Each template returns `{text, speech}` from
   engine output. Follow the i18n rules in `AGENTS.md`.

Validation: Cover allocation and conservation of paise, payer rejection,
exclusions, ambiguous names, draft commit restrictions, undo, reversals,
and payments with meaningful shared-package tests. Add explicit fast-check
property tests: allocated shares sum to the total, balances sum to zero, and
accepted payers sum to the total (mismatches are rejected).
Add an in-memory EventStore idempotency test: sending the same command twice
with the same idempotency key saves once.
Add golden-case tests whose English text and speech match `docs/READBACK.md`
exactly. Speech uses plain digits and "rupees", with no commas or ₹.
Render the golden case with pseudo-locale `xx`, whose templates wrap the
English text in `[[ ]]`; fail if any English text appears outside a template.

## Phase B — Dexie event store, replay, and export/import logic

1. Implement the Dexie EventStore without UI. Treat the event log as the source
   of truth; deletions append reversals.
   Include a ModelRuns table in the Dexie schema so C2 needs no migration.
2. Persist group versions, enforce idempotency, and atomically reject stale
   writes, including writes from competing tabs.
3. Rebuild derived state by replaying events. Export the event log as JSON.
4. Implement replace-only import, with no merge. Validate and replay the
   incoming log and verify balances before replacing any existing data.
   Support the confirmation and export-first flow to be exposed in C1.

Validation: Add explicit replay tests and export/import round-trip tests.
Verify persistence across database reopen, replay equivalence, invalid imports
leaving current data intact, replace-only behavior, idempotency, and stale
writes across independent connections. No UI in this phase.

## Phase C1 — apps/web PWA and expense screens

1. Create the React + Vite `apps/web` PWA. Apply the khata and bill-slip design: paper/slip backgrounds, ink and rule
   colors, 1px rules, 2–4px radii, and the confirm slip as the only shadow.
   Reserve owe-red and get-green for meaning and circles for the mic button.
2. Self-host Latin-only Noto Sans and IBM Plex Mono for right-aligned amounts
   with en-IN grouping. Route all UI strings through a locale key map.
   Use touch targets of at least
   48px and 120–180ms motion only for state changes. Follow all design bans.
3. Build the groups list, group ledger with newest expenses at the bottom,
   balance strip, add-expense form, and confirm slip using the documented
   paid/total, exclusions, split, balance effects, Edit, Read aloud, and Save
   layout.
4. Add who-owes-whom, exact-amount settlement with a `upi://pay` link and QR,
   mark paid, personal tape, and “why do I owe” explanations. Identify debt
   simplification as a greedy heuristic in UI documentation.
5. Connect every mutation to shared command handlers, including draft editing and
   explicit UI confirmation. Surface validation and stale-write errors.
6. Add the Backup screen with export and replace-only import. Require import
   confirmation and offer to export current data first; call Phase B logic
   that validates and replays before replacement.
7. Request persistent storage on first run and display the result. Configure
   the PWA for local-first use. Leave the utterance box and mic for C2.
8. Read aloud uses browser `speechSynthesis` with `lang=en-IN` on the template's
   `speech` string. If no English voice exists, show the `text` and say so.

Validation: Run Playwright flows for group/member setup, expense creation and
confirmation, balances, reversal/undo, settlement, personal entries, backup,
reload/offline use, persistent-storage outcomes, and read-aloud fallback.
Check the visual rules, amount formatting, touch targets, Latin font rendering,
and locale key map coverage.
Require Playwright screenshots at 390x844 and 360x800, reviewed against the
banned list in `docs/DESIGN.md`.

## Phase C2 — Utterance gateway and fake adapters

1. Implement the `docs/GATEWAY.md` pipeline: `SttAdapter` (skipped for text),
   context builder (members and aliases, current draft, now, INR, locale),
   `ParserAdapter`, then gateway. Typed text goes directly to a ParserAdapter;
   do not add a grammar or regex parser.
2. Define `ParserAdapter { id; parse(input, signal) -> {raw, usage?, latencyMs} }`
   and `SttAdapter { id; transcribe(audio, mime, hint?) -> {transcript, language?} }`.
   Use fake adapters in C2; reserve real STT/LLM calls for D. Never store audio.
3. Add `models.json` entries with `id`, `kind`, `provider`, `modelName`,
   `apiKeyEnv`, and `params`. Implement `mock-fixture` using the unchanged
   `tests/fixtures/utterances.json` and `scripted` using JSON pasted in the
   developer drawer.
4. Treat adapter output as untrusted: extract JSON and strip fences, validate
   each command with Zod, and cap each run at 10 commands. Check provenance:
   every amount must appear in the transcript; otherwise mark low confidence
   and ask. Resolve ambiguous nicknames through clarification, never guessing.
5. Reject stale draft versions and dry-run accepted commands to a draft, with
   the engine recomputing everything. Model-sourced commands can never commit;
   keep commitment a separate UI-only action.
6. Generate English-only (`locale=en`) read-back from engine output using the
   locale-keyed `docs/READBACK.md` templates returning `{text, speech}`, never
   model prose. Use browser `speechSynthesis` with `lang=en-IN` on `speech`.
   If no English voice exists, show `text` and say so.
7. Persist each ModelRun in IndexedDB with input, raw output, accepted,
   rejected, latency, and model id. Return `applied[]`, `rejected[{cmd,reason}]`,
   `clarifications[]`, `draftDiff`, `readback`, and `runId`.
8. Add the utterance box, mic, and developer drawer with model dropdown,
   dry-run toggle, scripted JSON input, raw output, and rejects. Without STT,
   show “Voice not configured, type instead”. No network calls in C2.
9. Add `pnpm eval --model <id>` to score resulting net balances rather than
   JSON equality. Report accuracy, rejected-command rate, and invariant
   violations. Run only fixtures whose `lang` is `"en"` and report how many
   fixtures were skipped.

Validation: Exercise both fake adapters, text bypass of STT, context building,
JSON extraction, schema failures, provenance failures, ambiguous aliases,
command limits, stale drafts, dry-run behavior, ModelRun persistence, and
UI-only commit enforcement. Verify templated read-back and speech fallback,
the gateway response shape, developer drawer, and fixture-based evaluation.
Add a Playwright flow: golden sentence -> confirm slip shows 800 each ->
Save -> balances update. Verify malformed scripted JSON changes no data and
an ambiguous nickname shows a picker.

## Phase D — Optional AI and voice integration

1. Add `apps/proxy` as a local key-holding proxy for AI calls. Keep secrets out
   of the browser and keep application data in IndexedDB.
2. Connect configured audio recording and POST/STT behavior and optional AI
   command proposals through the local proxy. Preserve the typed fallback.
3. Route proposals through the shared schemas and gateway. Keep financial
   calculations deterministic and require UI-only draft commitment.
4. Add one repair retry that sends validation errors back to the model.
   Connect real adapters to the existing model configuration and developer
   drawer from C2.

Validation: Verify proxy failure handling, malformed and rejected proposals,
ambiguous member references, dry-run behavior, and inability of voice/AI to
commit drafts. Verify that network use is limited to the documented AI path.

TODO(assumption): AI/STT providers, models, proxy protocol, and configuration
are unspecified. Resolve these before integrating external calls.

## Native mobile phase — authorized extension

Build `apps/mobile` (`@splitvoice/mobile`) on `phase-mobile`, using React Native
and Expo with Android first and iOS-compatible code. This user-authorized phase
adds native SQLite storage instead of browser IndexedDB for the mobile app.
The existing web app and protected decision/read-back/fixture files remain intact.

1. Expose a platform-neutral shared entry point without loading Dexie. Reuse
   the schemas, engine, handlers, event validation, projections, and templates.
2. Implement an expo-sqlite EventStore with migrations and transactional event,
   version, and deduplication writes. Reserve modelRuns and save device settings
   locally. Import existing web event-log backups without changing the format.
3. Port all C1 screens to native components, preserving the ledger design,
   bundled Latin fonts, locale keys, 48px targets, safe areas, keyboard handling,
   and Android back navigation. Add native database/storage status.
4. Use native TTS/voice listing, UPI linking and QR, file picking/sharing, and
   explicit replace-only backup confirmation with an export-first offer.
5. Run the shared EventStore contract against real SQLite, and test restart,
   concurrency/stale writes, rollback, replay and backup round trips. Add native
   integration flows and screenshot capture for the requested phone sizes.
6. Run root tests and typechecking, validate the native JS bundle, and record
   exact development/build commands. Do not download SDKs/emulators without
   permission; report native device/screenshot checks as untested if unavailable.

No WebView, accounts, server, microphone, utterance box, or AI integration is
included in this extension.

## Completion gate for every phase

- Run all available tests and required repository checks after the phase.
  Record failures and checks that could not run without claiming success.
- Review the diff for scope, prohibited file edits, and documented invariants.
- Write a phase note stating what works, what does not, and what is untested.
- Complete the current phase gate before starting the next phase branch.

The native mobile extension follows the same completion gate.


## Active direction override — web action foundation

The web PWA is the primary target again. Native development is suspended;
retain the existing apps/mobile implementation and earlier mobile work.
The current authorized implementation plan is docs/WEB-ACTIONS-PLAN.md.
The user has explicitly requested deterministic English parsing and a shared
action catalog now; this supersedes the earlier mock-only parser limitation
for this work. Cloud AI, proxy, microphone and native validation remain deferred.
The existing completion gate still applies.
