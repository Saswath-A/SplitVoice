<p align="center">
  <img src="apps/web/public/logo.jpg" alt="SplitVoice logo" width="160" />
</p>

<h1 align="center">SplitVoice</h1>

<p align="center">
  A local-first INR expense-sharing app with deterministic money math and multilingual voice commands (English, Hindi & Tamil).<br />
  AI only proposes actions — plain TypeScript calculates every rupee in integer paise, and nothing is saved until you confirm.
</p>

---

## Run with Docker

Make sure **Docker** is installed and running, then run:

```sh
docker compose up --build
```

Open **http://localhost:3000** in your browser.

- **Works out of the box with zero API keys**: Onboarding, predefined common groups, manual expense entry, balances, People & Personal totals, Demo data, and local English rules all work without a `.env` file.
- **Stop the app**: Press `Ctrl+C` (or run `docker compose down`).

### Optional: Enable Voice & AI Keys

You can add your **Sarvam** (speech-to-text) and **Gemini / Groq / OpenAI** (intent) keys in either of two ways:

1. **In the app**: Open **AI and Voice settings** in the top bar and save your keys for the current session.
2. **Using `.env`**:
   ```sh
   cp .env.example .env
   # Add your SARVAM_API_KEY and LLM key in .env
   docker compose --env-file .env up --build
   ```

### Optional: Open on Phone (with Microphone)

Browser microphone access requires `localhost` or HTTPS. To use SplitVoice on an Android phone over USB:

```sh
adb reverse tcp:3000 tcp:3000
```

Then open **http://localhost:3000** in Chrome on your phone.

---

## Key Features

- **Voice & Text Expense Entry**: Speak in English, Hindi, or Tamil, review the proposed changes, and confirm before saving.
- **Interactive Voice Replies**: Clarifications and confirmation summaries can be spoken back using the browser's Web Speech API.
- **Smart Person Matching**: Handles phonetic spelling variants, honorifics, and unknown names with an explicit **Add to group and continue** flow.
- **Cross-Group Personal & People Views**: Tracks overall balances, per-group dues, and individual balances in `en-IN` rupee formatting.
- **UPI Settlement & Backups**: Generates UPI links and QR codes for settlements, plus JSON backup export/import. All data stays in your browser's IndexedDB.

## Project Layout

- `apps/web` — React + Vite PWA (User Console & Developer Diagnostics)
- `apps/proxy` — Local Node API companion for Sarvam STT and LLM providers
- `packages/shared` — Deterministic integer-paise money engine, event log, schemas, and name matcher
