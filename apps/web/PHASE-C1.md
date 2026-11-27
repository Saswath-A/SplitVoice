# Phase C1 completion note

## What works

Implemented `@splitvoice/web` on `phase-c1` using React, Vite, and
vite-plugin-pwa. The app calls `@splitvoice/shared` directly in the browser and
saves financial events through the Dexie EventStore. Screens include groups,
the group ledger with newest entries at the bottom and a balance strip,
add-expense, confirmation, debts, settlement, personal tape, explanations, and
backup. Group creation, member creation/selection, multiple payers, all four
split types, exclusions, tax, Edit/Save, undo, and mark paid are connected to
the shared command handlers.

The confirmation preview comes from the engine, with the version used to
prepare it retained for Save. UI entry parsing and exact UPI amounts are shared
helpers using integer paise and BigInt intermediates; the UI formats amounts
with Intl en-IN. The UPI link and locally generated QR use the same URI, amount,
and entered payee. Opening UPI does not automatically record payment.

Backup offers export first and requires explicit confirmation for replace-only
import. The shared validator replays and verifies the log before replacement.
Device preferences use an IndexedDB settings table in schema version 2, retaining
the four Phase B tables. The app requests persistent storage on first run and
shows the saved result. The English locale setting defaults to en.

Read aloud uses the shared template's speech string with lang en-IN, preferring
an en-IN voice and accepting other English voices. The text remains visible
when no English voice exists. A Voice check line lists installed voice names
and languages. All authored UI strings use the locale key map.

The production build generates the manifest and service worker and precaches
the application and the two self-hosted fonts. Production offline reload was
verified with saved balances at both requested viewport sizes.

## Validation and screenshot review

The root unit suite contains 53 passing tests (51 shared, 2 web); root
typechecking and the production PWA build pass. The existing Phase A/B test
files and financial behavior were retained. Added shared tests cover safe
decimal parsing/round trips, share-weight validation, and exact UPI parameters.
The final `pnpm test` and `pnpm typecheck` runs completed successfully from the
workspace root after the implementation and browser checks.

Using the already installed Firefox with Playwright 1.62.0, seven browser test
cases passed across separate runs. The duplicate golden interaction case at
360x800 is intentionally skipped; the full interaction flow is at 390x844.
Coverage includes the dinner balances (+700, +100, -800, 0), undo, exact UPI
payee/amount, mark paid, export/wipe/import/reload, invalid import preserving
data, missing-English-voice fallback, editing a confirmation, personal logging,
and offline reload. Persistent-storage results and voices are stubbed in e2e
to make those flows deterministic. No browsers were downloaded.

Saved and visually reviewed 20 full-page images with viewports 390x844 and
360x800: groups, empty ledger, populated ledger, add-expense, confirm slip,
who owes whom, settle, why do I owe, personal tape, and backup. Automated checks
also verify horizontal overflow, 48px control heights, gradients, blur, and
extra shadows. Review against `docs/DESIGN.md` found no gradients, glass blur,
emoji icons, rounded card grids, colored icon circles, stock illustrations, or
“Welcome back” greeting. Rules use 1px lines; color indicates balance meaning;
the confirm slip has the only shadow. Noto Sans and IBM Plex Mono match the
original font files. Amount fields and displayed amounts use the mono font.

Captured files from this run are in:

- `apps/web/test-results/screenshots-390/`
- `apps/web/test-results/360/`
- `apps/web/test-results/golden/` (includes the exported backup)
- `apps/web/test-results/checks-390/`

These generated artifacts are ignored by Git. The exact commands for fresh
e2e runs and screenshot-only runs are in `apps/web/README.md`.

## What does not work

No known failures remain in the C1 checks. The utterance box, microphone,
parser/STT adapters, model drawer, and AI/proxy features remain in C2/D.
Form previews are temporary; only Save appends the UI expense. The UPI ID is
entered at settlement time because member payment addresses are not part of
the documented commands; this assumption is marked in the README.

## What is untested

Real UPI app handoff/payment and physical QR scanning, audible playback using
an installed English voice, actual browser persistence permission outcomes,
browser quota/eviction, multi-tab UI interaction, service-worker update prompts,
installation on a physical phone, and Chromium/Safari behavior were not tested.
Non-equal split and nonzero-tax form paths were typechecked and their underlying
engine behavior is unit-tested, but those form paths were not exercised by
Playwright.
Viewport screenshots use desktop Firefox at the specified sizes. Only English
UI/read-back and Latin fonts are implemented. Node v26.10.0 and pnpm 11.28.4
were used; Node v26.7.0 was not separately tested.

No API server, accounts, microphone, or utterance input was added.
`docs/DECISIONS.md`, `docs/READBACK.md`, and `tests/fixtures/` were not changed.
