# SplitVoice

A local-first INR expense-sharing khata. The React/Vite PWA is the active target;
IndexedDB and the shared deterministic paise engine remain authoritative. Manual
forms and English rule commands work without AI. Optional voice input sends audio
to Sarvam Saaras and an editable transcript to your configured intent provider.
All responses are visual. There is no speech playback.

## Run from the workspace root

Use Node 26 and pnpm 11.28.4. These commands work in POSIX shells:

```sh
pnpm install
cp .env.example .env
pnpm dev
```

Open http://127.0.0.1:5173. `pnpm dev` starts Vite and the **local-only** API
companion on 127.0.0.1:8787. No keys are needed for manual operations. Native
source is preserved outside the active workspace; no native build is involved.
Install explicitly: scripts do not run an implicit dependency installation.

For voice, set `SARVAM_API_KEY` in your untracked `.env`. Set the chosen intent
provider's key, `DEFAULT_INTENT_PROVIDER`, and a model ID available to your account
in `DEFAULT_INTENT_MODEL`. Restart the companion after environment changes.
Alternatively, enter keys in **AI and Voice settings**: they are held only in the
local server's expiring session memory, never in IndexedDB or backups. Select the
provider, model, supported response format and voice preferences, then save.
Connection tests make real requests and may consume credits.

Intent adapters: Gemini, Groq, OpenAI, OpenRouter, Sarvam AI, Anthropic, Mistral,
local Ollama, and explicitly trusted OpenAI-compatible endpoints. Model format
support varies; start with JSON plus runtime validation. No paid model is selected
by default. See [setup, protocols and security](docs/VOICE.md).

```sh
pnpm build
pnpm dev:proxy
# In another terminal:
pnpm preview
```

Preview normally uses http://127.0.0.1:4173 and proxies `/api` to the companion.
The PWA continues to expose saved financial data offline; cloud voice/intent
requests need connectivity. `pnpm dev:web` runs the web app alone.

## Voice diagnostics

Open **AI and Voice settings** for the guided Connect → Transcribe → Classify →
Review workspace. Check the local connection first; save speech and intent keys
separately. Transcription never triggers classification automatically. The page
shows specific failure remedies and exports a secret-free diagnostic report.
Restart an older proxy after updating. See [step-by-step diagnostics](docs/DIAGNOSTICS.md).

## Use it

Create a group, add You, Rahul and Arun, and select your identity using **Me**.
Record, stop, review/edit the recognized transcript, then submit it. Typing works
too. Try:

- I paid 1200 for dinner, split equally among everyone.
- Actually change dinner to 1500.
- Rahul paid me back 200.
- How much do I owe or receive?
- Undo the settlement.

Without an intent model these use the existing English grammar subset. With a
model, complex/multilingual commands use the same validated action registry and
engine. Multilingual accuracy is **not verified**. Ambiguous names present choices;
invented amounts/IDs fail validation. Use digits for amounts and INR only.

Financial changes default to a complete preview and explicit confirmation.
Settings can allow one clearly resolved expense below a chosen limit to save
immediately with undo. Modifications, settlements, reversals and multi-step plans
always require confirmation. Cancel saves nothing; stale previews must be reviewed
again. Payment links and recorded settlements remain separate.

Backup exports only financial events. Restore validates schemas, replay and
balances before atomically replacing data. Old web backups remain importable;
new workflow events require this version or newer. Export before restoring.

Append `?dev=1` for the action explorer and independent dry-run JSON diagnostics.
Read [the action catalog](docs/ACTIONS.md) and [provider contract](docs/ACTION-PROVIDERS.md).

## Validate

```sh
pnpm test
pnpm typecheck
pnpm lint
pnpm build
pnpm eval
pnpm benchmark
```

`lint` checks syntax and project security policies; typecheck performs semantic
checks. `eval` measures the existing English rules and reports future-language
skips. `benchmark` replays 200 labels to test the harness, **not provider accuracy**.
An opt-in live run and comparison commands are in [benchmark instructions](benchmarks/README.md).
No normal test, build, or benchmark command consumes paid credits.

Browser tests require an already installed Playwright-compatible browser; scripts
do not download browsers. For the Firefox installation in this workspace:

```sh
env PW_PORT=5183 PW_BROWSER=firefox PW_EXECUTABLE_PATH=/home/dragn/.cache/ms-playwright/firefox-1538/firefox/firefox pnpm test:e2e
```

Tests include manual flows, offline reload, commands, mocked voice/AI settings,
atomic plans and backup, with screenshots at 390x844 and 360x800. Set
`PW_SKIP_BUILD=1` only after a fresh build. Artifacts live in
`apps/web/test-results/`. Live microphone hardware and provider accounts still
need a user-operated smoke test; automated provider and audio tests use mocks.
