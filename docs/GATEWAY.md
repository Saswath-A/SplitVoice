Pipeline: SttAdapter (skipped for text) -> context builder (members+aliases,
current draft, now, INR, locale) -> ParserAdapter -> gateway:
  1. extract JSON (strip fences), zod-validate each command
  2. provenance check: every amount must appear in the transcript, else low
     confidence and ask
  3. resolve nicknames (ambiguous -> clarification, never a guess)
  4. dry-run to a draft; the engine recomputes everything
  5. templated read-back (en/ta/hi) from engine output, never from the model
  6. persist a ModelRun: input, raw output, accepted, rejected, latency, model id
Response: {applied[], rejected[{cmd,reason}], clarifications[], draftDiff,
           readback, runId}
Interfaces:
  ParserAdapter { id; parse(input, signal) -> {raw, usage?, latencyMs} }
  SttAdapter    { id; transcribe(audio, mime, hint?) -> {transcript, language?} }
Rules: adapter output is untrusted. A model-sourced command can never commit.
Cap 10 commands per run. Stale draft version -> reject. One repair retry that
sends validation errors back to the model (Phase D). Never store audio.
models.json entries: {id, kind, provider, modelName, apiKeyEnv, params}.
Fake adapters: mock-fixture (looks up tests/fixtures/utterances.json) and
scripted (returns JSON pasted in the dev drawer).
pnpm eval --model <id>: score resulting net balances, not JSON equality.
Report accuracy, rejected-command rate and invariant violations.
