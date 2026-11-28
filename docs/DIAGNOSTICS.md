# Voice diagnostics

Open **AI and Voice settings** from the web app. This route is now a dedicated
four-step workspace, styled after the supplied Scaler/Wispr reference: dark ink,
pale yellow, lavender and cobalt, with a sequential working area and a request
inspector. The existing financial screens retain the khata design. There are no
gradients, glass effects, fake activity, audio responses or changes to money maths.

## Start here

1. Stop the old development process and run `pnpm dev` from the workspace root.
   Open http://127.0.0.1:5173. This starts both Vite and the local proxy on 8787.
   If you run `pnpm dev:web`, run `pnpm dev:proxy` in another terminal too.
2. Open **AI and Voice settings**, then **Check local connection**. This checks
   the local proxy/session and does not call a paid provider. An old proxy version
   tells you to restart it. A disconnected proxy is not an invalid API key.
3. In **Connect**, enable Sarvam input, paste the Sarvam key only, and choose the
   speech model. **Save speech settings** does not validate an unfinished custom
   intent endpoint. Session keys remain in server memory, never IndexedDB.
4. Configure the intent provider separately: provider, exact model ID available
   to your account, and its key. If Sarvam also supplies intent classification, the same Sarvam
   credential serves both adapters. **Save intent settings**. Start with JSON
   with runtime validation; native schema/tool support depends on the model.
   Advanced configuration is expandable. Save ledger identity/preferences with
   **Save AI settings** if you use them, particularly for new voice-created groups.
5. Continue to **Transcribe**. Record/stop or upload a short supported clip.
   Press **Transcribe audio** explicitly. Neither recording nor transcription
   sends an intent request. Audio remains memory-only; discarding or leaving the
   page releases it. Microphone tracks stop on cancel, step change and unmount.
6. Review/edit the recognized transcript, including names and numeric amounts.
   Check the detected language and transcription latency. Continue to **Classify**.
   You can also choose **Type a transcript instead**, which makes no STT request.
7. Press **Classify transcript**. Only the text and minimal current-group context
   are submitted. Inspect the schema-validated action proposal and provider/model
   metadata. Reported tokens/cost appear only if the provider returns them.
8. Press **Validate and preview**. The shared engine resolves entities, validates
   amounts and calculates balances in a dry run. Financial events are not written.
   Ambiguous names require selecting a candidate. Changing the transcript or
   group/identity invalidates the previous proposal/preview.
9. **Continue in ledger** hands the same classified proposal and selected candidates
   to the normal action pipeline, with a fresh engine preview and no second intent
   request. Financial mutations still require **Confirm action**. No diagnostic
   button directly saves an expense or records a payment.

Stored/configured keys are labelled as present, **not verified**. A successful
provider test is separate. Connection tests make real requests and may consume
credits. Sarvam's test sends a silent WAV; no-speech errors from that sample are
not proof of a bad key. Use real speech in Transcribe to check recognition quality.
No live keys or paid calls were used during implementation/automated verification.

## Finding the failure

The page distinguishes missing/rejected keys, expired sessions, refused access,
quota/billing limits, rate limits, missing models, unsupported response formats,
endpoint trust, network failures, timeouts and invalid audio/model output. It shows
safe local request IDs, failing stage, selected provider/model, local HTTP status,
provider HTTP status when known, and latency. It never displays upstream error
bodies, authorization headers or API key values. Permission and quota errors are
not reported as invalid credentials. Model/format errors have their own remedies.

Concurrent session bootstrap is coalesced. If a local request is rejected before
reaching a provider because its session/CSRF token expired, the client reconnects
once and reapplies non-secret preferences. It never retries a provider's rejected
key as a local session error, or resurrects expired session keys. Enter those keys
again; environment keys remain on the local server. Leading/trailing paste
whitespace is removed. Multiline keys and pasted authorization headers receive
an actionable error before any network request.

**Download diagnostic report** exports bounded request metadata, model IDs and key
presence/source only. It excludes API key values, CSRF/session tokens, audio,
transcripts, action payloads and financial records. Request history is memory-only.
Normal classification proposals/rejections are recorded in the existing local
ModelRuns table, outside financial backups. Reports and screenshots from automated
tests use fake credentials and mocked provider responses.

## Verification and limits

Run from the root:

```sh
pnpm test
pnpm typecheck
pnpm lint
pnpm build
env PW_PORT=5183 PW_BROWSER=firefox PW_EXECUTABLE_PATH=/home/dragn/.cache/ms-playwright/firefox-1538/firefox/firefox pnpm test:e2e
```

The existing installed Firefox is used; no browsers are downloaded. After a fresh
build, `PW_SKIP_BUILD=1 PW_REUSE_SERVER=0` skips rebuilding while still requiring
a new, exclusively managed preview server. The dedicated
spec is `tests/e2e/diagnostics.spec.ts`. It captures each stage and failure UI at
390x844 and 360x800, plus a 1280px desktop view. Tests verify no automatic intent
request after STT, no financial writes during dry-run, hand-off without another
model call, confirmation-only saving, safe reports, missing-step gates and speech
configuration independent of unfinished intent configuration. Provider and session
integration tests cover error classification and redaction.

This remains a single-user loopback companion. Hosted multi-user use, live
provider/model availability, account balances, real microphone hardware and
multilingual recognition accuracy are unverified. The page can diagnose actual
provider rejection but cannot make an expired key, unavailable model or exhausted
account work. No account balance or price is invented. See VOICE.md for the full
security boundary. Protected docs/DECISIONS.md, docs/READBACK.md, the utterance
fixtures, native source and unrelated user changes remain untouched.

Reference: [Scaler/Wispr](https://hackos.scaler.com/wispr/).
Protocol/error references checked:
[Sarvam STT](https://docs.sarvam.ai/api-reference/speech-to-text/transcribe),
[Groq errors](https://console.groq.com/docs/errors),
[Gemini troubleshooting](https://aistudio.google.com/docs/troubleshooting).

Validation: 136 unit/integration tests pass; typecheck, project lint and production
build pass. The final focused browser run passes 8/8. Full regression and the
legacy error-message assertion updates are documented in
[the phase note](../apps/web/PHASE-DIAGNOSTICS.md). Live API keys remain unverified.
