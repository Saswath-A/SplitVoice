# Voice prototype

The financial source of truth is the existing append-only IndexedDB event log. There is no SQLite copy. Backups, existing data and manual forms use the same shared engine and schema as before.

## Runtime

`pnpm dev` starts Vite on 5173 and the existing Node local companion on 8787. Set `SARVAM_API_KEY` and `GROQ_API_KEY` in the ignored root `.env`. Keep `DEFAULT_INTENT_PROVIDER=groq` and `DEFAULT_INTENT_MODEL=openai/gpt-oss-20b`. The existing advanced adapters remain available for compatibility; this prototype uses Sarvam and Groq by default.

Browser audio goes through AudioWorklet, mono mixing and a stateful resampler to little-endian 16-bit PCM at 16 kHz, in 100 ms frames. The local `/api/stt/live` WebSocket authenticates the existing session and CSRF token, then connects only to `wss://api.sarvam.ai/speech-to-text-realtime/ws`. The Sarvam key is an upstream header, never a browser URL or stored browser setting. The stream uses `saaras:v4`, automatic language detection, fast partials, VAD and `mode=translate`. Partials are source-language transcription; final turns are English. The normal command panel finishes after the first finalized turn. Diagnostics can continue until Stop. Maximum session length is ten minutes.

English, Tamil and Hindi are provider-supported. Tanglish/Hinglish and accent accuracy depend on Sarvam and the selected LLM; they are not guaranteed by local rules. No browser speech-recognition substitute or fake provider is used in production. Short recorded clips are decoded and sent as valid mono PCM WAV, avoiding fragile browser-container handling. Uploaded compressed clips require browser decoding support; WAV/MP3/FLAC uploads retain their separate REST path.

`POST /api/interpret` first normalizes the finalized or typed instruction into English, preserving names, amounts, dates and directions. It then calls the actual configured LLM with the canonical implemented action schemas and bounded group context. Each stage validates JSON. Explicit numeric changes in translation fail closed. Interpretation cannot execute code, query SQL, invent database IDs or compute authoritative balances.

The browser resolves actual entities, calculates a preview using the shared engine and asks for confirmation. A confirmed Workflow is sent to `POST /api/execute` with its event snapshot. The backend validates/replays history and runs the same deterministic engine. It retains no financial database. The browser verifies the returned events using the same engine, then commits them through the existing Dexie EventStore transaction, with idempotency and full-log stale protection. No network await occurs inside the IndexedDB transaction. Unconfirmed previews, ambiguous references and cancellation write no financial data.

Manual forms continue to use IndexedDB directly without requiring network services. A voice financial save requires the local backend. Import/export still uses the original event-log JSON; provider keys and audio are excluded.

## Prototype actions

Supported operations include create/switch/list groups; add/list members and select current user; create/update/reverse expenses; change payer or multiple payers; equal/exact/percentage/share splits; include/exclude/select participants; expense description/date changes; balance, pairwise and explanation queries; record/reverse settlements; expense listing/search; and undo. The LLM receives only implemented prototype actions. Confirm and Cancel are local controls tied to the pending preview. Financial mutations always require confirmation, regardless of the legacy instant-save preference.

Follow-ups use the active group, a pending proposal, missing fields, recent referenced entities and five recent expense descriptions/dates. Full transaction history is sent only to the local execution endpoint, never to the LLM. Ambiguous entities require selectable clarification. Unknown actions fail closed.

## Verification

```sh
pnpm test
pnpm typecheck
pnpm lint
pnpm build
pnpm test:e2e tests/e2e/live-transcription.spec.ts tests/e2e/voice.spec.ts tests/e2e/diagnostics.spec.ts
```

Use an already installed Playwright browser; do not download one automatically. For the installed Firefox on this machine:

```sh
PW_PORT=5183 PW_BROWSER=firefox PW_EXECUTABLE_PATH=/home/dragn/.cache/ms-playwright/firefox-1538/firefox/firefox pnpm test:e2e tests/e2e/live-transcription.spec.ts tests/e2e/voice.spec.ts tests/e2e/diagnostics.spec.ts
```

Browser tests use an oscillator as an in-memory audio source and explicitly mocked provider messages. Backend tests exercise real local HTTP/WebSocket transports with provider fixtures. These tests verify lifecycle, schemas, financial execution and storage; they do not measure live recognition or LLM accuracy.

For the required live demonstration, use a new empty group containing You, Rahul and Arun. Speak the following, confirming every mutation:

1. I paid 1200 for dinner, split among everyone. Expect +800, -400, -400.
2. டின்னர் செலவை 1500 ரூபாயா மாத்து. Expect +1000, -500, -500.
3. Rahul enakku 200 rupees thiruppi kuduthaan. Expect +800, -300, -500.
4. How much does everyone owe me? Expect +800 for You.
5. Undo the last repayment. Confirm. Expect +1000, -500, -500.
6. Reload; verify identical balances. Export and restore a backup in an isolated browser profile and compare the event log and balances.

Provider failures are visual and do not fall back to fabricated successes. Missing credentials, account restrictions or unavailable models must be corrected in the provider dashboard/settings. Restarting the backend clears session-only credentials.

Official references: [Sarvam realtime](https://docs.sarvam.ai/api/api-guides-tutorials/speech-to-text/realtime-streaming), [Groq GPT OSS 20B](https://console.groq.com/docs/model/openai/gpt-oss-20b), [Groq structured outputs](https://console.groq.com/docs/structured-outputs).
