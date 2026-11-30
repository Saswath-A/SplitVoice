# Voice action engine implementation plan

Branch: feature/voice-action-engine. Baseline: 90 shared + 2 web tests pass,
4 future-language cases skipped; typecheck and production PWA build pass.
Existing uncommitted web action foundation is a prerequisite, not new voice work.
Preserve unrelated PLAN.md, native source, lockfile changes and core export.

The current request authorizes Phase D, real provider adapters and visual-only
responses. It supersedes prior mock-only and read-aloud instructions. Protected
decisions/read-back/utterance fixtures remain unchanged.

1. Snapshot the related existing foundation; explicitly exclude native from the
   active workspace. Keep all native files intact. Disable web speech playback.
2. Extend the canonical registry with strictly validated wire action plans,
   decimal rupee extraction, Unicode/exact/fuzzy-choice resolution, relative dates,
   bounded conversation and dependency references. No model-generated IDs/math.
3. Preview whole plans through existing handlers. Add atomic multi-group workflow
   events with full-log stale checks, idempotency and validated backup replay.
4. Build a dependency-light Node local proxy: loopback/Host/Origin/CSRF checks,
   isolated expiring sessions, environment or memory-only keys, trusted endpoint
   policies, cancellation, timeouts, bounded retries, redacted errors/rate limits.
5. Add Sarvam Saaras REST STT and separate Gemini/Groq/OpenAI/OpenRouter/Sarvam/
   Anthropic/Mistral/Ollama/custom adapters, using verified official protocols.
6. Integrate microphone lifecycle, editable transcript, hybrid local controls,
   provider/model/key settings, diagnostics, previews/choices/undo in the khata.
   No TTS or audio persistence. Manual operations stay independent of providers.
7. Add >=200 labelled multilingual benchmark cases, mock harness tests and an
   explicitly gated live benchmark. Do not make paid calls during development.
8. Run tests, typecheck, syntax/policy lint and semantic type checking, build, browser flows/screenshots at both
   phone widths. Write a phase note, security/setup/provider/action docs and
   logical commits containing no secrets, generated files or unrelated work.

Security target is a single-user local companion, not an unauthenticated hosted
multi-user service. Refuse non-loopback binding. Runtime keys are per-session and
memory-only; environment keys belong to the local operator. Hosted deployment
requires a separate authenticated service and credential vault before exposure.
