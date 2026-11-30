# SplitVoice Architecture (For Multi-Agent & LLM Review)

SplitVoice is a local-first INR expense-sharing web application (Splitwise-style) with manual forms, typed commands, and multilingual voice input. All financial calculations are performed deterministically in integer paise; AI models are untrusted proposers that only output schema-validated action plans, and every financial mutation requires explicit user confirmation.

---

## 1. Core Architectural Invariants

1. **Deterministic Money Math**: All amounts are stored and calculated as integer paise (no floating-point arithmetic in money paths). Splits use largest-remainder rounding, payer totals must equal expense totals, and net group balances always sum to zero.
2. **Local-First Persistence**: All financial state lives in the browser's IndexedDB (`Dexie`). There is no remote database or multi-user sync server.
3. **AI Proposes, Engine Validates, User Confirms**: LLMs never compute shares, balances, or dates, and never write directly to storage. They return a JSON `IntentPlan` (`schemaVersion: 1`) which is validated by Zod and previewed by `VoiceActionEngine` before the user clicks **Confirm action**.
4. **Zero Browser Credentials**: API keys for speech (Sarvam) and intent LLMs (Gemini, Groq, OpenAI, Anthropic, OpenRouter, Mistral, Ollama, Custom) stay in `.env` or in-memory session storage inside `apps/proxy` (`http://127.0.0.1:8787`), never in `VITE_*` variables or browser storage.
5. **Locale-Keyed UI**: All user-facing strings in `apps/web` go through `apps/web/src/locale.ts` (`t()`), and currency/date formatting uses `Intl` (`en-IN` grouping).

---

## 2. Monorepo Structure

Managed with `pnpm` workspaces (`pnpm-workspace.yaml`):

| Package / Directory | Purpose |
| :--- | :--- |
| `packages/shared` (`@splitvoice/shared`) | Deterministic money engine, event-log replay, Zod schemas, `DexieEventStore`, `ActionSession`, `RuleBasedParser`/`MockParser`, `VoiceActionEngine`, `intentRequest`/`parseIntent`. |
| `apps/web` (`@splitvoice/web`) | React 19 + Vite PWA. Hosts the User Console (Groups, People, Group Ledger, Personal Tape, Backup) and Developer Console (`VoiceStudio` diagnostics). |
| `apps/proxy` (`@splitvoice/proxy`) | Local Node HTTP + WebSocket companion (`127.0.0.1:8787`) holding API keys in env/memory, proxying Sarvam STT and LLM providers, and running `/api/execute` dry-runs. |
| `tests/e2e` | Playwright end-to-end tests (`actions`, `c1`, `diagnostics`, `live-transcription`, `voice-proxy`, `voice`). |
| `scripts/` | `dev.mjs` (starts proxy + web), `lint.mjs` (syntax & policy lint), `compare-benchmarks.mjs`. |
| `docs/` | Design & specification docs (`DECISIONS.md`, `COMMANDS.md`, `DESIGN.md`, `APP.md`, `GATEWAY.md`, `PROTOTYPE.md`, etc.). |

---

## 3. Data & Storage Layer (`IndexedDB` / `Dexie`)

SplitVoice uses two IndexedDB databases in the browser:

1. **`splitvoice` (`DexieEventStore` in `packages/shared/src/dexie-store.ts` + `apps/web/src/data.ts`)**
   - Append-only event log (`events`), per-group optimistic concurrency versions (`groupVersions`), `modelRuns` (non-authoritative AI diagnostic logs), and `settings` (`selectedGroup`, `selectedMember`, `aiConfig`, `locale`, `persistentStorage`).
   - `replay(events)` reconstructs `State` (`groups`, `expenses`, `ledger`, `drafts`, `personal`) deterministically from the event log.
   - `ActionSession` enforces idempotency keys and `expectedVersion` / `expectedLog` checks before committing events.
   - Supports full JSON export/import with balance verification (`EXPORT_BACKUP`, `IMPORT_BACKUP`).

2. **`splitvoice-members` (`apps/web/src/members-db.ts`)**
   - Separate Dexie database with table `members: 'id, &nameKey'` (`nameKey = name.trim().toLowerCase()`).
   - Stores saved people once to prevent duplicate entries across groups.
   - `syncMembersFromState(state)` backfills existing group members on load/reload.
   - `availableMembersForGroup(directory, group)` filters out people already in a group so they can be added via a dropdown without duplicate entry.
   - `computePeopleBalances(...)` computes each person's cross-group net balance with the active user using `simplifyDebts(balances(state, group.id))`.

---

## 4. Voice & LLM Pipeline (`apps/web` ↔ `apps/proxy`)

```text
Browser Mic (AudioWorklet /PCM16 16kHz)
   │  ws://127.0.0.1:5173/api/stt/live (Vite WS proxy -> :8787)
   ▼
apps/proxy/src/live-stt.ts
   │  wss://api.sarvam.ai/speech-to-text-realtime/ws (saaras:v4, mode=translate, vad)
   ▼
Live Transcript (English) ──► User stops speaking
   │  POST /api/interpret { transcript, context: voice.minimalContext(ctx) }
   ▼
apps/proxy/src/prototype.ts :: interpret()
   ├─► Stage 1: HttpIntentProvider.normalize()  -> English instruction + amount preservation check
   └─► Stage 2: HttpIntentProvider.classify()   -> IntentPlan JSON validated against prototypeActions + Zod
   │
   ▼
apps/web :: VoiceActionEngine.preview()
   ├─► requiresClarification === true  -> ClarificationBox (user types/speaks missing info -> Update command)
   └─► status === 'preview'            -> Confirmation Slip (Before/After + Balance deltas)
                                            │  User clicks "Confirm action"
                                            ▼
                                     Remote / Local execution + IndexedDB commit
```

### 4.1 Speech-to-Text (Sarvam AI)
- **Realtime streaming** (`apps/web/src/live-transcriber.ts` + `apps/web/public/pcm-capture.js` + `apps/web/src/pcm.ts` + `apps/proxy/src/live-stt.ts`):
  - Browser captures mono audio via `AudioWorkletNode` (`splitvoice-pcm`), resamples to 16 kHz `Int16` PCM frames (100 ms / 3200 bytes), and sends binary frames over WebSocket (`/api/stt/live`, subprotocol `splitvoice-live` + `csrf.<token>`).
  - Proxy forwards base64 `audio_input` frames to `wss://api.sarvam.ai/speech-to-text-realtime/ws` (`model=saaras:v4`, `language_code=auto` or selected `*-IN`, `mode=translate`, `stream_type=fast`, `encoding=linear16`, `sample_rate=16000`, `endpointing=vad`) and streams back `transcript.partial`, `transcript.final`, and `done`.
- **Clip transcription** (`POST /api/stt` in `apps/proxy/src/stt.ts`):
  - Accepts recorded/uploaded audio (≤ 8 MB, ≤ 30 s) converted to WAV when needed and posts multipart form-data to `https://api.sarvam.ai/speech-to-text`.

### 4.2 Intent Interpretation & Provider Abstraction (`apps/proxy/src/providers.ts`)
- **`/api/interpret`** (`apps/proxy/src/prototype.ts`):
  1. `normalize()`: Translates/normalizes the transcript to an English instruction while verifying that no numeric amounts were altered (`normalization-changed-amount` guard).
  2. `classify()`: Restricts the JSON schema and action list to `prototypeActions` and calls `HttpIntentProvider.classify()`.
- **`/api/intent`** (used by Developer Console / direct classification):
  - Calls `HttpIntentProvider.classify()` with primary provider and retries once on `session.config.fallback` if a `retryable` `ProviderError` occurs.
  - `ProxyIntentProvider.classify()` (`apps/web/src/ai-client.ts`) runs `parseIntent()` and performs one automatic `context.repair` retry if Zod validation fails.
- **Supported Providers** (`apps/proxy/src/config.ts` & `providers.ts`):
  - `gemini` (`/models/{model}:generateContent`, `x-goog-api-key`)
  - `anthropic` (`/messages`, `x-api-key`)
  - `ollama` (`/api/chat`, loopback-only)
  - OpenAI-compatible (`/chat/completions`): `groq`, `openai`, `openrouter`, `mistral`, `sarvam`, `custom` (`TRUSTED_CUSTOM_ENDPOINTS` allowlist).
  - Supports `format`: `'json'`, `'schema'` (native JSON schema), or `'tool'` (`propose_actions` function calling).

### 4.3 Context Sent to the LLM (`VoiceActionEngine.minimalContext`)
Defined in `packages/shared/src/voice/controller.ts`. Never includes raw balances, full ledger history, or database IDs:
- `activeGroup`: Active group name or `null`
- `currentUser`: Active member name (fallback `preferences().selfName`)
- `groups`: Up to 20 groups (`{ name, aliases }`)
- `members`: Active group members (`{ name, aliases }`)
- `currency`, `locale`, `now`, `timeZone`
- `selectedExpense`, `recentExpenses` (last 5 non-reversed `{ title, date }`)
- `recentMembers` (last 4 referenced names), `previousAction`
- `pendingPlan`, `missingFields`, `clarification` (for multi-turn clarification follow-ups)

### 4.4 Confirmation & Execution
- `VoiceActionEngine.preview()` resolves member/group/expense names against current `State`, computes exact paise deltas, and returns either:
  - `status: 'clarification'` (renders `ClarificationBox` in `CommandPanel.tsx` so the user can type or speak missing details and click **Update command**),
  - `choices` (disambiguation buttons for ambiguous names), or
  - `status: 'preview'` (Confirmation Slip showing Before/After and balance deltas).
- On confirmation, `apps/web/src/remote-store.ts` posts `{ command, events, options, confirmed: true }` to `/api/execute` (which runs `InMemoryEventStore.execute` as a stateless verification step) and commits the resulting events into the browser's `DexieEventStore`.

---

## 5. Frontend Architecture (`apps/web`)

The UI is split cleanly into two modes (indicated by a header badge in `apps/web/src/App.tsx`):

1. **User Console**:
   - **Groups** (`screen === 'groups'`): Groups-first landing view (group list + create group form; voice/command panel is hidden here).
   - **Group Ledger** (`screen === 'ledger'`): Responsive 2-column desktop workspace (balances, actions, ledger tape, and member picker on the left; sticky `CommandPanel` on the right) that stacks to 1 column on phones.
     - `LiveVoiceControls` runs in `compact` mode: press **Start live transcription**, speak, press **Stop and finish transcript**, see an inline spinner while loading, and go directly to the Confirmation Slip (hiding LLM/normalization internals).
     - **Members** section offers **Add from saved people** (from `splitvoice-members`) plus duplicate-checked new member creation.
   - **People** (`screen === 'people'`): Splitwise-style friends/people directory showing net cross-group balances (`owes you` / `you owe` / `Settled up`) and a 1-click **Add to group** selector.
   - **Personal Tape** (`screen === 'personal'`): Cross-group summary (`computePersonalSummary` in `apps/web/src/personal-summary.ts`) showing overall group balance, total owed/owing, group share, personal expenses, total spending, clickable group balances, and manual personal expense logging.
   - **Debts / Settle / Explain / Backup**: Simplified debt transfers with UPI link & QR code generation (`qrcode`), per-member balance explanation, and JSON backup export/import.

2. **Developer Console** (`screen === 'settings'`, `apps/web/src/VoiceStudio.tsx`):
   - Separate 4-step testing & diagnostics workbench (**Connect → Transcribe → Classify → Review**) with provider key configuration, connection tests, audio clip upload/recording, raw JSON inspection, request activity log, and diagnostic report download.

---

## 6. Security & Isolation Boundaries

- **Localhost-only proxy** (`apps/proxy/src/server.ts` & `live-stt.ts`): Binds to `127.0.0.1` and rejects non-loopback `Host`, `remoteAddress`, or `Origin` values not in `ALLOWED_ORIGINS`.
- **Session & CSRF**: `splitvoice_session` `HttpOnly; SameSite=Strict` cookie paired with `x-splitvoice-csrf` header (or `csrf.<token>` WebSocket subprotocol) checked via `timingSafeEqual`.
- **SSRF & Redirect Protection**: `endpoint()` validates protocols (`https:` for cloud, loopback for Ollama, `TRUSTED_CUSTOM_ENDPOINTS` for custom) and `providerFetch()` sets `redirect: 'error'`.
- **Error Sanitization**: Upstream provider error bodies and API keys are never returned to the browser or written to diagnostic reports.
- **Rate & Size Limits**: 30 requests/min per session, 768 KB JSON body limit (8 MB for audio/execute), 1 MB provider JSON response cap, 10-minute / 19.2 MB live audio stream limit.

---

## 7. Running & Verifying

- **Dev**: `pnpm dev` (via `scripts/dev.mjs`, starts `@splitvoice/proxy` on `:8787` and `@splitvoice/web` on `:5173`).
- **Typecheck**: `pnpm typecheck`
- **Unit tests**: `pnpm test` (`@splitvoice/shared`, `@splitvoice/web`, `@splitvoice/proxy`)
- **Lint**: `pnpm lint` (`node scripts/lint.mjs`)
- **E2E tests**: `pnpm test:e2e` (Playwright)

---

## 8. Suggested Review Questions for Agents / LLMs

When reviewing this architecture, please evaluate:
1. **Money & State Integrity**: Are there any paths where floating-point math, stale `groupVersions`, or unconfirmed AI outputs could mutate `DexieEventStore` or miscalculate cross-group balances (`personal-summary.ts`, `members-db.ts`)?
2. **Identity Matching Across Groups**: `personal-summary.ts` and `members-db.ts` match a user across groups by `member.id` or normalized `name` (`nameKey`). What edge cases exist if two groups have different people with the same first name?
3. **Voice & Clarification UX**: Are there race conditions in `SarvamLiveTranscriber` / `CommandPanel` / `ClarificationBox` when cancelling, switching groups mid-request, or submitting follow-ups?
4. **Proxy Security**: Are there any gaps in `server.ts`, `live-stt.ts`, `config.ts`, or `providers.ts` regarding CSRF, WebSocket framing, prompt injection via `context`, or error disclosure?
5. **Responsive UI & Accessibility**: Does `App.tsx` / `CommandPanel.tsx` / `style.css` handle mobile (360px) and desktop (1080px+) cleanly while adhering to `docs/DESIGN.md`?
