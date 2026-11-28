# SplitVoice web — active target

Run all commands from the workspace root. Node 26 and pnpm 11.28.4 are expected.

```sh
pnpm --filter @splitvoice/web... install
pnpm dev
```

The development app is at `http://127.0.0.1:5173`. The app runs command handlers
from `@splitvoice/shared` in the browser and saves its event log in IndexedDB.
There is no API server. Device settings (English locale, selected group/member,
and the persistent-storage request result) use an IndexedDB settings table
added in schema version 2. Existing Phase B tables are retained.

The UI uses the specified khata palette, ruled ledger rows, right-aligned money,
and a single shadow on the confirmation slip. Noto Sans and IBM Plex Mono are
copied from the repository fonts and served locally. No remote fonts or assets
are required. Authored UI strings use `src/locale.ts` and the shared action locale maps; financial parsing,
calculations, read-back, and exact UPI amounts come from the shared package.

Amounts entered into the form are rupees, including the total and payer amounts.
Tax is included in the total. Exact split values are rupees, percent split
values are percentages, and share weights are whole numbers. Preview validates
the command through the shared engine without writing an expense. Save submits
the UI command using the group version captured by the preview. A stale save
requires another review. The ledger retains reversal rows after undo.

Debt simplification is a greedy heuristic, not a promise of the fewest payments.
Settlement uses the engine's exact transfer amount and the UPI ID you enter
for the named payee. The QR encodes the same `upi://pay` URI as the link.
Opening UPI does not mark a debt paid; use Mark paid after the payment occurs.

Backup exports the event log. Import explicitly offers an export first and
requires confirmation before calling the shared replace-only import. A valid
import replaces events and metadata; device preferences remain on this device.

Read aloud uses the shared template's speech string with `lang=en-IN`. The
first available English voice is used, preferring en-IN. With no English voice,
the app keeps the text visible and explains the missing voice. The Voice check
line lists installed voices and updates on `voiceschanged`.

## Checks and e2e commands

```sh
pnpm test
pnpm typecheck
pnpm --filter @splitvoice/web build
```

The Playwright dependency is local to `@splitvoice/web`. The e2e specs are in
`tests/e2e/c1.spec.ts` at the repository root. E2e tests build the production PWA
and start Vite preview automatically, so port 5173 must be free. A Chromium
browser compatible with the installed Playwright must already be available:

```sh
pnpm --filter @splitvoice/web test:e2e
```

Playwright is pinned to 1.62.0 to match the existing Firefox 1538 installation
in this environment ([upstream browser manifest](https://raw.githubusercontent.com/microsoft/playwright/v1.62.0/packages/playwright-core/browsers.json)).

Run just the requested interaction flow at 390x844:

```sh
pnpm --filter @splitvoice/web test:e2e --project=390x844
```

Save screenshots of every screen at both sizes:

```sh
pnpm --filter @splitvoice/web test:e2e --grep 'screenshots of every C1 screen'
```

Use an existing Firefox instead, with an explicit installed executable if needed:

```sh
env PW_BROWSER=firefox PW_EXECUTABLE_PATH=/path/to/firefox pnpm --filter @splitvoice/web test:e2e
```

No command in these scripts downloads browsers. Screenshots, backup downloads,
and retained failure traces are under `apps/web/test-results/`. Screenshot
tests check both 390x844 and 360x800 for horizontal overflow, touch-target
height, gradients, blur, and extra shadows. Review the saved images against the
remaining banned-list rules as well. The screenshot test captures groups,
empty and populated ledger, add-expense, confirm slip, debts, settlement,
explanation, personal tape, and backup.

For repeat checks against an already built production preview, set
`PW_SKIP_BUILD=1`. This skips the build and allows reuse of the preview on port
5173. Leave it unset for a fresh build and automatic preview startup.

The production build generates a manifest and service worker and precaches
the app and local fonts. The e2e suite includes an offline reload check.
The service worker is enabled in production/preview, not in Vite development.

UPI IDs are entered at settlement time because the command
schemas do not define member payment addresses. UI form previews are temporary;
only pressing Save appends the expense. The typed action interface is now available. Cloud parsing and microphone input remain deferred.


## Web action foundation

The root development/build/preview commands now target this application.
Manual expense creation, groups/members, settlement, undo, personal logging,
backup export and confirmed restore use the shared ActionSession. An explicit
confirmation is required for manual undo, settlement and personal mutations.
The shared registry defines supported operations, strict schemas, confirmation
rules, previews, execution and pending domain dependencies. Normal UI uses
structured results; JSON diagnostics are opt-in with ?dev=1.

Command history and conversational references are held in memory and cleared
when group or identity changes. The event log and selected identity persist.
Dates in search refer to recording dates in the local timezone, because the
current model has no editable occurrence-date field. See ../../docs/ACTIONS.md.

Use PW_PORT=5183 for isolated browser verification if 5173 already has a dev
server. Reusing a development server cannot verify PWA offline behavior.
