# Voice delivery report

Implemented on `feature/voice-action-engine`, extending the existing web PWA.
Native work is suspended; original native files and unrelated user edits are
preserved. No remote push was performed.

The shared registry now derives strict provider action schemas. The existing
engine still owns all money calculations; atomic Workflow events support ordered
multi-group plans, dependencies, stale checks, persisted deduplication, reversal,
replay and backup validation. Optional occurrence dates are additive to old logs.

The web application adds recording/stop/cancel/duration, Sarvam transcription,
editable transcripts, typed input, local control rules, structured previews,
clarification choices, confirmation, undo, provider settings and diagnostics.
Responses are visual only. Existing forms, PWA and IndexedDB remain available
without a provider. No TTS, native implementation or paid AI calls were added
to normal tests.

Intent transports: Gemini, Groq, OpenAI, OpenRouter, Sarvam, Anthropic, Mistral,
local Ollama, and explicitly trusted OpenAI-compatible endpoints. Their protocol
requests are mock-tested; live APIs and model availability remain unverified.
Runtime keys live in expiring local-server memory; environment keys stay on the
local operator's server. Neither belongs in financial backups/browser storage.
The companion refuses remote binding and is not a hosted multi-user backend.

Implemented actions and disabled dependencies are in [ACTIONS.md](ACTIONS.md).
This includes expense create/edit/reverse, four split types, multiple payers,
inclusion/exclusion/tax/date, net balances/explanations, search, settlements,
UPI generation, groups/members, personal logging, navigation and backup. Group
archive/removal, historical member removal, restoration lineage, categories,
personal edit/reverse and authoritative pairwise IOUs remain disabled/absent.
No fake success handlers were introduced.

Baseline: 90 shared + 2 web tests, 4 future-language skips; typecheck/build passed.
Final: 106 shared + 16 proxy + 5 web tests passed; five deliberate skips comprise
four future-language grammar cases and the opt-in benchmark. Root typecheck,
project syntax/policy lint, production proxy/PWA build and English eval passed.
The build warns about the 588 kB minified client chunk. English eval: 17 pass,
4 future-language skips. The 200-case label-replay benchmark is a harness check,
not a claim of provider/language accuracy or performance. No cost/usage was
fabricated. Machine-readable mock results are in local ignored benchmark-results/.

Firefox full regression: 25 pass, one existing 360x800 C1 flow intentionally
skipped. Both phone sizes cover the real proxy credential session, mock voice
lifecycle, AI workflows, existing manual forms, persistence/backup, offline PWA
and screenshots/design checks. The final ten-test voice rerun also passed after the last context/preview cleanup;
see [phase note](../apps/web/PHASE-VOICE.md). No browsers were
downloaded. Real microphones, Safari/Chromium, live providers and multilingual
accuracy remain unverified. Digits/INR and conservative reference resolution are
intentional limitations. See [security/setup](VOICE.md) and
[benchmark instructions](../benchmarks/README.md).

Run from the workspace root:

```sh
pnpm install
cp .env.example .env
pnpm dev
```

Open http://127.0.0.1:5173. Add Sarvam and your chosen intent-provider key/model
in the untracked environment file, or use session-only key fields in AI and Voice
settings. Save settings before recording. Connection tests consume real credits.
Restart the local proxy after changing environment variables. Build with
`pnpm build`; run `pnpm dev:proxy` and `pnpm preview` in separate terminals for
local production preview. See README for exact installed-Firefox e2e commands.

Logical commits before this documentation commit:

- 3733b32 — preserve the pre-existing web action foundation prerequisite.
- 9f8014b — validated voice plans and atomic engine workflows.
- c1c2761 — secure local provider adapters and Sarvam STT proxy.
- 08ab0a8 — web voice/settings/context integration and browser coverage.
- e8d5904 — multilingual labels, sandbox metrics and opt-in live comparisons.

The final working tree intentionally retains the user's original PLAN.md,
shared-package native export, native lockfile changes, apps/mobile/ and core.ts.
The original 36 unrelated/native files were hash-checked unchanged. Protected
DECISIONS.md, READBACK.md and utterance fixtures are unchanged.

Files changed by voice implementation commits (A=added, M=modified):

```text
M	.env.example
M	.gitignore
A	apps/proxy/package.json
A	apps/proxy/src/config.ts
A	apps/proxy/src/providers.ts
A	apps/proxy/src/server.ts
A	apps/proxy/src/stt.ts
A	apps/proxy/src/types.ts
A	apps/proxy/test/providers.test.ts
A	apps/proxy/test/server.test.ts
A	apps/proxy/tsconfig.json
M	apps/web/README.md
M	apps/web/package.json
A	apps/web/public/fonts/NotoSansDevanagari.ttf
A	apps/web/public/fonts/NotoSansTamil.ttf
A	apps/web/src/AiSettings.tsx
M	apps/web/src/App.tsx
M	apps/web/src/CommandPanel.tsx
A	apps/web/src/VoiceControls.tsx
A	apps/web/src/ai-client.ts
M	apps/web/src/format.ts
M	apps/web/src/locale.ts
A	apps/web/src/recorder.test.ts
A	apps/web/src/recorder.ts
M	apps/web/src/style.css
A	apps/web/src/voice-actions.ts
M	apps/web/tsconfig.json
M	apps/web/vite.config.ts
A	benchmarks/README.md
A	benchmarks/commands.json
M	package.json
M	packages/shared/package.json
M	packages/shared/src/actions/handlers.ts
M	packages/shared/src/actions/parser.ts
M	packages/shared/src/actions/registry.ts
M	packages/shared/src/actions/schemas.ts
M	packages/shared/src/actions/session.ts
M	packages/shared/src/actions/text.ts
M	packages/shared/src/actions/types.ts
M	packages/shared/src/dexie-store.ts
M	packages/shared/src/domain.ts
M	packages/shared/src/event-log.ts
M	packages/shared/src/index.ts
M	packages/shared/src/schemas.ts
A	packages/shared/src/voice/controller.ts
A	packages/shared/src/voice/messages.ts
A	packages/shared/src/voice/protocol.ts
A	packages/shared/src/voice/resolution.ts
M	packages/shared/test/actions.test.ts
A	packages/shared/test/benchmark-support.ts
A	packages/shared/test/benchmark.test.ts
A	packages/shared/test/voice.test.ts
M	pnpm-lock.yaml
M	pnpm-workspace.yaml
A	scripts/compare-benchmarks.mjs
A	scripts/dev.mjs
A	scripts/lint.mjs
M	tests/e2e/actions.spec.ts
M	tests/e2e/c1.spec.ts
A	tests/e2e/voice-proxy.spec.ts
A	tests/e2e/voice.spec.ts
```

Documentation delivered with this report additionally updates README.md,
docs/ACTIONS.md, docs/ACTION-PROVIDERS.md and docs/VOICE-PLAN.md, and adds
this report, docs/VOICE.md and apps/web/PHASE-VOICE.md.
