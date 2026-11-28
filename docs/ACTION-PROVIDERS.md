# Future transcript and AI provider contract

No cloud provider, credentials, microphone recording or on-device model is
implemented. ParserAdapter, AIParser, SpeechRecognitionProvider and
TextToSpeechProvider interfaces reserve the boundaries in actions/parser.ts.
RuleBasedParser implements only the documented English subset. MockParser is
explicitly a development JSON adapter; ActionSession forces mock results to dry
run even if a caller requests execution.

A future provider should:

1. Accept a transcript and parserContext(): active group, selected member,
   member names/aliases/IDs, recent expense and latest-settlement references, recent successful action,
   pending command, local date/timezone, INR and locale. No full database or keys.
2. Return ParseResult containing an action matching actionSchema, or a structured
   clarification/unsupported response. Do not return JavaScript, SQL or writes.
3. Submit via ActionSession.submit(), never call persistence from the adapter.
   Strict runtime schemas reject malformed/extra fields; exact resolvers reject
   invented IDs, cross-group references, ambiguous members and expense ties.
4. Trace proposed amounts to the input. The external-AI boundary checks money
   provenance before preview; totals may be sums of explicitly mentioned payer
   allocations. A provider cannot make up an amount from conversational context.
5. Let the existing deterministic engine calculate all allocations, balances and
   rounding. Return a structured preview and selectable clarification options.
6. Require a fresh explicit user confirmation for mutations; the private preview
   supplies command key and expected version. Execute only via the registry's
   EventStore path. Reject stale previews, persist atomically, replay, refresh UI,
   then generate the response. Never turn a payment-link query into a settlement.

Audio recognition should produce a transcript, then enter this same pipeline.
English local speech synthesis currently reads the template speech string with
lang=en-IN. If there is no English voice, the browser displays the text and a
notice. No nonfunctional microphone control is shown.

Developer diagnostics is explicitly enabled with ?dev=1. It uses an independent
ActionSession, so dry runs cannot overwrite a user's real pending preview. Rule,
mock and structured JSON inspection never persists, including when confirm is
called on a dry-run token. Raw payloads and errors remain out of normal screens.
