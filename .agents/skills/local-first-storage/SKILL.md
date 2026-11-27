---
name: local-first-storage
description: Use for any code that reads or writes saved data.
---
- IndexedDB (Dexie) holds an append-only event log. Balances are projections.
- Every write is one transaction with a per-group version check and an
  idempotency-key check.
- Never store audio. Never put API keys in the browser bundle.
- Export/import the event log as JSON. Import replays and verifies balances.
- Unit-test storage with fake-indexeddb.
