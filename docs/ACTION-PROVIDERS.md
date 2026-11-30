# Transcript and provider contract

The working implementation is documented in [VOICE.md](VOICE.md). The shared
`voice/protocol.ts` defines IntentProvider, SttProvider and a registry-derived
strict Zod action-plan schema. The proxy implements nine intent transports and
Sarvam STT; browser adapters call only the local proxy, never upstream APIs.

1. Accept a transcript and bounded minimal context, treating both as untrusted data.
2. Return human names, decimal rupee strings and explicit earlier-step dependencies.
   Never return SQL, JavaScript, database IDs to invent, or calculated balances.
3. Validate the complete response with the shared schema. Resolve actual entities
   in TypeScript. All fuzzy/tied matches ask for a user choice.
4. Verify amount/date provenance, then preview through the existing deterministic
   handlers. Whole plans persist atomically, with stale/idempotency protection.
5. Confirm a specific private plan token. Cancel never persists. Financial changes
   use engine events/reversals; providers cannot access IndexedDB.

RuleBasedParser remains an offline English subset. MockParser is an explicitly
labelled development adapter forced to dry-run mode. Complex/multilingual commands
require a configured provider and are live-unverified. Local confirm/cancel/undo,
settings/back/help controls still go through normal confirmation/validation.

The `?dev=1` drawer uses an independent dry-run session. Its structured/mock
payloads never persist. ModelRuns for normal AI requests record proposals and
rejections locally, not proof that a financial mutation was confirmed. Financial
backups exclude these diagnostics, settings, credentials and recordings.

There are no TTS/voice responses. STT supplies an editable transcript only.
