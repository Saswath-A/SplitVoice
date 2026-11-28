# SplitVoice

A local-first INR expense-sharing khata. The web PWA is the active development
and demonstration target. All money is integer paise, calculated by the shared
deterministic engine. IndexedDB is the web source of truth; there is no server.

## Run from the workspace root

Node 26 and pnpm 11.28.4 are expected. Use POSIX shell commands:

```sh
pnpm --filter @splitvoice/web... install
pnpm dev
```

Open http://127.0.0.1:5173. For a production PWA:

```sh
pnpm build
pnpm preview
```

Vite preview prints its URL (normally http://127.0.0.1:4173).
Root dev/build/preview/test/typecheck target web and shared, excluding native.
The existing Expo/SQLite implementation in apps/mobile is preserved but
suspended. No APK, mobile dependencies, or native-device validation is needed.

## Use the action system

Create a group, add You, Rahul and Arun, and select your identity using Me.
Manual forms remain available. Try these English commands in the khata:

- I paid 1200 for dinner, split equally among everyone.
- Actually change dinner to 1500.
- Rahul paid me back 200.
- How much do I owe or receive?
- Undo the settlement.

Every financial change shows an engine-calculated preview and requires explicit
confirmation. Ambiguous names and expenses require selection. Cancel never
saves. Balance queries are immediate. The parser implements documented English
grammars only; it is not general AI. There is no microphone or cloud provider.

Append ?dev=1 to enable the action explorer and diagnostic JSON drawer. Its
rule, structured JSON and explicitly labelled mock modes are dry-run only.
Normal command input never accepts executable code or database statements.

Backup exports the complete event log; restore validates, replays, checks
balances and atomically replaces the log after confirmation. Export first if
you want to retain current records. Existing web backups remain importable.
Read aloud uses local English speech synthesis, preferring en-IN; missing
voices leave the text visible and show a notice.

## Validate

```sh
pnpm test
pnpm typecheck
pnpm build
pnpm eval
pnpm test:e2e
```

Browser tests require an already installed Playwright-compatible browser. No
script downloads browsers. For the existing Firefox installation here:

```sh
env PW_PORT=5183 PW_BROWSER=firefox PW_EXECUTABLE_PATH=/home/dragn/.cache/ms-playwright/firefox-1538/firefox/firefox pnpm test:e2e
```

This builds and starts an isolated preview. PW_PORT avoids interfering with a
running development server. After a fresh build, PW_SKIP_BUILD=1 skips rebuilding.
Screenshots and traces are written to apps/web/test-results at 390x844 and
360x800. Multilingual eval cases are future-provider cases, reported as skipped.

See [action catalog](docs/ACTIONS.md), [provider contract](docs/ACTION-PROVIDERS.md),
[implementation plan](docs/WEB-ACTIONS-PLAN.md), and
[web details](apps/web/README.md).
