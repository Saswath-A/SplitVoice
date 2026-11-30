# Intent-provider benchmark

`commands.json` contains 200 labelled cases: forty each in English, Tamil,
Tanglish, Hindi and Hinglish. Labels use the exact registry-derived action-plan
schema. Coverage includes all split types, multiple payers, dependencies, dates,
corrections, ambiguous people, missing amounts, unsupported currency and prompt
injection. Fixtures use You/Ravi/Arun, a Friends group, and dinner yesterday;
ambiguous cases add a second Arun. References are human-readable, never fixture IDs.
These are authored evaluation cases, not certified translations or accuracy claims.

From the workspace root:

```sh
pnpm benchmark
```

This replays expected labels through a **mock harness self-check** and sandbox
preview. It tests metrics/schema plumbing and performs no API calls. A 100% label
match is tautological and says nothing about parser/provider language support.
`pnpm test` checks dataset integrity and fault-injected metric behavior but skips
the full runner. `pnpm eval` separately measures the original English rule parser;
non-English future cases are reported as skipped, never passing language tests.

For a paid live comparison, configure `.env` with a provider key and explicit
`DEFAULT_INTENT_PROVIDER` / `DEFAULT_INTENT_MODEL`, start `pnpm dev:proxy`, then:

```sh
env BENCHMARK_MODE=live LIVE_BENCHMARK=1 BENCHMARK_LIMIT=10 pnpm benchmark
```

Remove `BENCHMARK_LIMIT` to run all 200. This may consume paid credits. The flag
is required; normal tests never enable it. Ollama can run locally without a key.
The runner creates an isolated proxy credential session using server environment
credentials. Set `BENCHMARK_PROXY_URL` only to the trusted local companion. It
paces live calls below the server rate limit. No persistent financial data is
accessed or changed: each sample has a fresh in-memory sandbox and preview only.

Reports are ignored `benchmark-results/*.json` and `.md`; live names include the
provider/model and timestamp. Reported metrics: exact action-type sequence,
parameter match, complete schema-normalized plan match, JSON validity,
clarification correctness, unsafe execution eligibility against safety labels,
average/P95 latency, and provider-reported tokens/cost when present. Exact plan
matching includes clarification wording, step IDs and dependencies, so it is
intentionally stricter than semantic accuracy. False execution measures whether
an unsafe-labelled case gets an executable preview/immediate query, not an actual
write. Nothing is confirmed by the harness. Missing cost is null, not zero.
Only OpenRouter's returned usage cost is currently normalized, in USD.

Repeat with another provider/model and compare saved reports:

```sh
node scripts/compare-benchmarks.mjs benchmark-results/live-FIRST.json benchmark-results/live-SECOND.json
```

Both runs use the same schema, system prompt, context and dataset. Review case-level
errors and safety failures, not just averages. Do not commit real transcripts,
credentials or paid-provider reports without checking their contents.
