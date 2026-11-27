---
name: command-gateway
description: Use for commands, utterances, parser adapters, drafts and the gateway.
---
- A parser adapter only proposes commands. Its output is untrusted.
- Validate every command with zod, then recompute in the engine.
- A model-sourced command can never commit. Commit is a separate user action.
- Amounts must be traceable to the transcript (provenance check).
- Unknown member, ambiguous nickname or more than 10 commands: reject or ask.
- Read-back text comes from templates filled by engine output, never from the model.
- Persist every run: input, raw output, accepted, rejected.
