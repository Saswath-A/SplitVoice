# Voice diagnostics phase note

Branch: feature/voice-diagnostics. This work extends the current voice engine;
no shared financial code, native implementation, protected decisions/read-back
or utterance fixtures were changed.

## What works

- Single-flight credential session bootstrap prevents competing cookies/CSRF
  tokens within the client. Expired local sessions reconnect once and restore
  non-secret settings. Provider-authentication failures are not replayed as local
  session failures; expired runtime keys are never silently restored.
- Keys are trimmed, pasted headers/multiline keys are rejected before requests,
  and speech settings can be saved separately from unfinished intent settings.
  Model/provider selection and saved settings are distinguished in the workspace.
- Provider failures are categorized as auth, permission, quota, rate limit, model,
  format, endpoint, network, timeout or invalid response. The proxy returns only
  fixed categories and safe request/stage/status metadata, never upstream bodies.
- A free local connection check separates proxy availability from provider access.
  Request history is bounded in memory; downloadable reports exclude keys, tokens,
  audio, transcripts, action payloads and financial records.
- The new reference-inspired diagnostics route has Connect, Transcribe, Classify
  and Review steps. Recording or uploading does not make an intent request.
  Transcription and classification require separate clicks. Text can bypass STT.
- Recorded audio is memory-only, with track cleanup and explicit discard. Uploaded
  MP3/FLAC/Opus names are forwarded with their supported extensions.
- Dry-run previews reuse the existing shared engine. A validated proposal hands
  off to a fresh normal ledger preview without a second model call. Only the
  existing confirmation flow can persist financial mutations.

## Validation

Baseline: 127 unit/integration tests passed, with five intentional skips.
Final root checks: 136 pass (106 shared, 19 proxy, 11 web), five intentional skips;
typecheck, syntax/project-policy lint and production build pass. The client bundle
retains the size warning (about 623 kB minified).

Full Firefox regression: 29 passed, one existing intentional skip, and two legacy
assertions expected the old generic error wording. Those expectations were updated
to require the new specific invalid-action-plan explanation. The final focused
rerun passed 8/8: all six diagnostics cases plus both corrected legacy cases.
Across the runs, all 31 active browser scenarios were verified. No test was removed.

Screenshots at 390x844, 360x800 and 1280px desktop were reviewed against the supplied
reference and DESIGN.md banned list. Browser checks verify each stage, no intent
request after STT, key isolation/redaction, no financial writes during diagnostics,
confirmation-only saving after hand-off, failure remedies, safe reports, real
HTTP credential sessions, and existing manual/PWA/backup flows. Verified indicators
update after actual transcription/classification, not merely key storage.

An orphaned preview from an interrupted run was identified and stopped by its
exact process ID. PW_REUSE_SERVER=0 now permits a fresh owned preview while using
PW_SKIP_BUILD=1, preventing accidental attachment to stale test servers. No user
development server was stopped. No browser was downloaded.

## What is not verified

No real API credentials or paid provider calls were used. Actual account access,
credit limits, model availability and microphone hardware remain user-operated
checks. Mocks test error handling and HTTP formats; they do not prove that a live
key works or that multilingual recognition is accurate. The local proxy remains
single-user/loopback only. No hosted credential service, speech playback or native
work was introduced. See docs/DIAGNOSTICS.md for setup and troubleshooting.


## Follow-up: microphone transcription returned Sarvam HTTP 400

The running proxy health check returned 200. An upstream Sarvam 400 confirms that
this request passed the local non-empty-key guard; it does not establish that the
key is valid. The browser saves non-secret preferences; entered keys remain in
proxy session memory. The old generic report cannot establish the exact cause.

Corrected recorder shutdown to wait for the final dataavailable/stop event before
releasing tracks. Added sanitized categories for unreadable audio and deprecated
models, with speech-specific model guidance. No user's browser credentials were
read or used for a live provider call. No running user server was restarted.

Validation: 139 tests pass (106 shared, 20 proxy, 13 web), with five intentional
skips. Typecheck, project lint and production build pass. A real Firefox
MediaRecorder using a synthetic in-memory tone produced a decodable WebM/Opus
clip: 20,741 bytes, 1.2135 seconds, all tracks stopped after finalization. No audio
was persisted or submitted to Sarvam. User microphone hardware and the exact
provider rejection remain unverified; retry with the documented recommended
saaras:v4 / transcribe settings and a new short recording.
