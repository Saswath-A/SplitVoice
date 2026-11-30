# SplitVoice

An INR expense-sharing web prototype with manual forms and voice commands. The shared deterministic engine calculates money in integer paise. Records stay in your browser’s IndexedDB. Native source is preserved but is outside active development.

## Requirements

- **Node.js 26** (developed with 26.7.0).
- **pnpm 11.28.4**.
- A current browser with microphone access.
- Internet access and provider credentials for voice/AI. Manual expense forms need no API keys.

Check `node --version` and `pnpm --version`. If pnpm is missing:

```sh
npm install --global pnpm@11.28.4
```

Docker, Expo and Android tooling are not needed. Run every command below from the repository root, where `pnpm-workspace.yaml` is located.

## 1. Download and install

Clone this repository using its GitHub **Code → HTTPS** URL, or download and extract the ZIP. Enter the project folder:

```sh
pnpm install
cp .env.example .env
```

Copy the environment file once. Do not overwrite an existing `.env` containing your keys.

## 2. Configure real API credentials

Edit the new root `.env` in a text editor:

```env
SARVAM_API_KEY=your_sarvam_key
GROQ_API_KEY=your_groq_key
DEFAULT_INTENT_PROVIDER=groq
DEFAULT_INTENT_MODEL=openai/gpt-oss-20b
PROXY_PORT=8787
```

Get the speech key from [Sarvam AI](https://dashboard.sarvam.ai/) and the interpretation key from [Groq API keys](https://console.groq.com/keys). Check credits, realtime speech API access and model permissions. Paste only the key, without `Bearer` or a header name. Keep the other `.env.example` defaults for a local run.

The default path uses **Sarvam Saaras v4 realtime streaming** and **Groq / openai/gpt-oss-20b**, with JSON output and runtime validation. Requests can consume provider credits.

Keys stay on the local backend. Never upload your real `.env`, put secrets in frontend `VITE_` variables, or share keys in screenshots and issues. Real environment files and credential directories are ignored by Git.

Alternatively, enter keys in **AI and Voice settings** and save speech and intent settings separately. These keys live only in the backend’s expiring memory session; restarting the backend clears them. A “configured” label does not prove the provider accepted a key.

## 3. Start both services

```sh
pnpm dev
```

Keep the terminal open. Open **http://127.0.0.1:5173**.

| Service | Address |
| --- | --- |
| Web app | http://127.0.0.1:5173 |
| Local API companion | http://127.0.0.1:8787 |

Stop with **Ctrl+C**. Restart after changing `.env` or pulling backend updates. Your friend should run this on their own computer. GitHub hosts the source; uploading the repository does not start the backend or configure keys. GitHub Pages alone cannot run this voice workflow. The backend binds only to the local machine.

## 4. Try the app

1. Create a group, add **You**, **Rahul** and **Arun**, and select yourself using **Me**.
2. Open **AI and Voice settings**. Enable Sarvam microphone input and save speech settings. Select **Groq**, **openai/gpt-oss-20b** and **JSON** mode, then save intent settings. Older saved browser settings override environment defaults.
3. Return to the group and choose **Start live transcription**. Allow microphone permission. Partial words appear while speaking. Pause, or choose **Stop and finish transcript**.
4. Finalized speech is translated into English and sent for normalization and interpretation. Review the English instruction, payer, participants, amount and balance changes.
5. Choose **Confirm action** to save or **Cancel action** to discard. Every financial voice change requires confirmation. Typed commands and manual forms remain available.

Try these in an empty group, confirming each mutation:

| Instruction | Expected balances: You / Rahul / Arun |
| --- | --- |
| I paid 1200 for dinner, split among everyone. | +₹800 / −₹400 / −₹400 |
| Change dinner to 1500. | +₹1,000 / −₹500 / −₹500 |
| Rahul paid me back 200. | +₹800 / −₹300 / −₹500 |
| How much does everyone owe me? | You should receive ₹800 |
| Undo the last repayment. | +₹1,000 / −₹500 / −₹500 after confirmation |

Reload the same URL and check persistence. Tamil examples to try: “டின்னர் செலவை 1500 ரூபாயா மாத்து” and “Rahul enakku 200 rupees thiruppi kuduthaan.” Tamil, Hindi and code-mixed Tanglish/Hinglish accuracy depend on the providers. These are test instructions, not claimed live results. Always review names, amounts, dates and payment directions.

In diagnostics, **Connect → Transcribe → Classify → Review** remain separate manual steps. Dry-run review does not save financial data. There is no text-to-speech or audio response.

## Lower browser overhead: production preview

Build once:

```sh
pnpm build
```

Run the compiled backend in one terminal:

```sh
pnpm --filter @splitvoice/proxy start
```

Run the preview in another terminal:

```sh
pnpm preview
```

Open **http://127.0.0.1:4173**. Keep both terminals open. This avoids development hot reload and file watching. Rebuild after pulling source changes.

IndexedDB belongs to the exact browser profile and origin: ports 5173 and 4173 have separate data. Use the same URL for reload checks. Use **Backup** to transfer records; export before a replace-only import.

## Run with Docker

Start both the web app and local API companion with one command (no `.env` or API keys required):

```sh
docker compose up --build
```

Open **http://localhost:3000**. Groups, manual expenses, balances, Personal/Contacts tabs, Demo data, and local English rules work without keys; AI/voice features show a key-not-set notice until you configure keys in **AI and Voice settings** or pass your `.env`:

```sh
docker compose --env-file .env up --build
```

To use the Docker app on an Android phone with microphone access, enable USB debugging, forward port `3000` (`adb reverse tcp:3000 tcp:3000` or Chrome `chrome://inspect/#devices`), and open **http://localhost:3000** on the phone.

## Troubleshooting

| Problem | What to check |
| --- | --- |
| Proxy unavailable or live connection fails | Start both services with `pnpm dev`. Restart an old backend after pulling updates. |
| Key looks saved but requests fail | Save the correct provider’s settings. A Sarvam key does not configure Groq. Session keys disappear after restart or expiry. |
| 401 / invalid credentials | Check the key in the provider dashboard; remove any `Bearer` prefix. |
| 403 / access refused | Check account activation, project permissions and model/API access. This alone does not prove a key is invalid. |
| 429 / quota or rate limit | Check credits, billing and request limits. Avoid repeated connection tests. |
| Intent model unavailable | Save Groq with `openai/gpt-oss-20b`, JSON mode, or an exact model available to your account. |
| Sarvam rejects a live session | Check realtime access and language settings. Live streaming uses `saaras:v4`. |
| Audio rejected | Prefer live transcription or choose a valid short WAV file. Empty clips and files over 8 MB are rejected. |
| Microphone unavailable | Allow permission, check the input device, and use localhost or a secure context. Type instead if unsupported. |
| Preview is stale | Submit the instruction again and review a fresh preview. |
| Port already in use | Stop the earlier SplitVoice process with Ctrl+C before starting another. |
| Data seems missing | Return to the same browser profile and URL, or restore a backup. |

Report the stage, provider, model, HTTP status and local request ID. Diagnostics can download a report excluding keys, audio and transcript contents. Do not share credentials or private backups.

## Tests and current limitations

```sh
pnpm test
pnpm typecheck
pnpm lint
pnpm build
```

Stop the running development/preview services before browser tests; the suite starts its own servers. Browser tests require an already installed Playwright-compatible browser. Scripts do not automatically download browsers:

```sh
pnpm test:e2e
```

For an existing Firefox installation, use its path on your own computer:

```sh
PW_PORT=5183 PW_BROWSER=firefox PW_EXECUTABLE_PATH=/absolute/path/to/firefox pnpm test:e2e
```

Artifacts go to `apps/web/test-results/`, including screenshots at 390×844 and 360×800. Automated tests use provider fixtures and synthetic audio; they verify software behavior, not live recognition or LLM accuracy. Normal tests do not consume paid credits.

**The voice prototype is still being verified.** No successful live-provider or physical microphone demonstration is claimed without configured credentials and an actual run. Production provider failures remain errors, not fake successes. Manual financial operations remain independent of AI availability.

## Architecture

- `packages/shared`: schemas, deterministic money engine, event log, action registry and voice validation.
- `apps/web`: React/Vite PWA, manual forms, microphone capture and the authoritative financial IndexedDB database.
- `apps/proxy`: local Node backend holding keys, Sarvam streaming, LLM interpretation and confirmed command execution. It does not keep a second financial database.

Confirmed voice commands run through the shared engine on the backend. The browser verifies the receipt and commits it through the existing atomic, idempotent Dexie transaction. Balances are projections of events. Backups remain event-log JSON and exclude keys and audio.

See [prototype behavior](docs/PROTOTYPE.md), [voice architecture](docs/VOICE.md), [diagnostics](docs/DIAGNOSTICS.md) and [action catalog](docs/ACTIONS.md). Financial voice changes always require confirmation, regardless of older instant-save notes.
