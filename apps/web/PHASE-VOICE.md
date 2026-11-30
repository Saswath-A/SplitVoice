# Voice action engine phase note

Branch: feature/voice-action-engine. The current request authorizes the local
key-holding proxy and real STT/LLM transports, replacing the earlier mock-only
phase boundary. UI responses are now visual only. Protected decision/read-back
fixtures and original native files were not changed.

## Works

- Existing khata manual flows, shared paise calculations, local IndexedDB, PWA
  offline reload and financial backup compatibility remain intact.
- Registry-derived strict wire plans, exact/alias/fuzzy-choice resolution,
  conservative amount/date provenance, occurrence dates and bounded context.
- Pure whole-plan preview, explicit-token confirmation, stale-log checks,
  persisted idempotency, cross-group dependencies and atomic workflow transactions.
  Storage-failure tests prove rollback of events, versions and idempotency keys.
- Expense creation/edit and all four splits, payers/exclusions/tax, settlement
  recording/edit/reversal, net explanations, search, navigation, personal logging
  and the existing registry operations. Edit undo restores previous values via
  new events; metadata removal is not invented.
- Sarvam multipart STT and nine configurable intent transports with mock-tested
  request/response formats, authentication, usage normalization, cancellation,
  timeout, retry/fallback and sanitized errors.
- Microphone lifecycle, recording duration, editable transcript, typed alternative,
  structured previews/choices/results/undo, settings and diagnostics in the khata.
- Loopback-only companion with Origin/Host/CSRF/session checks; environment or
  memory-only keys; custom endpoint trust; request limits and no raw audio storage.
- 200 authored multilingual benchmark labels, fault-injected harness tests,
  explicitly gated paid live runner and machine-readable/comparison reports.

## Validation

Baseline: 90 shared tests + 2 web tests passed, 4 future-language cases skipped;
shared/web typecheck and web production build passed.

Final root checks: 106 shared + 16 proxy + 5 web tests passed. Five intentional
skips are four future-language English-parser cases and the opt-in benchmark run.
Typecheck, syntax/project-policy lint, proxy/PWA production build and English eval
passed. Eval: 17 passing English assertions, 4 future-language skips. Mock benchmark:
200 label replays; this is a harness self-check, not provider/language accuracy.

Firefox full browser regression: 25 passed, 1 existing narrow-layout C1 flow
intentionally skipped. This includes all new voice/AI flows at 390x844 and 360x800,
the real HTTP session/CSRF companion, existing manual forms, UPI, undo, backup,
offline reload and design-rule checks. Screenshots were reviewed against DESIGN.md.
The final focused voice rerun passed all 10 tests at both widths after the
preview/context cleanup. No browser was downloaded.

## Does not work / remains disabled

The domain has no group archival/deletion policy, historical member removal,
restoration lineage, categories/category analytics, personal-entry edit/reversal
or uniquely determined pairwise IOUs. These are disabled or absent from model
execution, with dependencies in the catalog. No arbitrary redo/SET_BALANCE/SQL,
automated payment, native development, TTS or audio responses are provided.

The English rules are a bounded grammar subset. Live AI/STT accuracy is not
established by mocks. Digit amounts and INR are required. Ambiguous people,
transactions, currencies and unsupported date expressions ask for clarification.
Whole multi-step plans are limited to ten engine commands. Group/member metadata
cannot be undone through deletion; financial reversal remains supported.

## Untested / deployment limits

No live provider credentials were used and no paid API calls were made. Real
microphone hardware, production provider/model availability, multilingual quality,
account billing and provider retention require user-operated smoke tests. Browser
recording tests use a fake MediaRecorder; HTTP provider tests use injected responses.
Only the installed Firefox was verified; Safari/Chromium hardware/media behavior
remains unverified. Production build warns about the existing large client bundle
(now about 588 kB minified).

The companion is for a single local operator. Hosted multi-user deployment is
unsupported and refused by default; it needs authentication, authorization and a
credential vault. Environment credentials belong to the local operator. IndexedDB
and local proposal transcripts are not encrypted. Custom endpoint trust is an
explicit operator decision. See docs/VOICE.md before exposing any service.

Original unrelated PLAN.md, apps/mobile, shared core export/helper and native
lockfile edits remain uncommitted and preserved. Only the new empty proxy importer
is included in the lockfile commit.
