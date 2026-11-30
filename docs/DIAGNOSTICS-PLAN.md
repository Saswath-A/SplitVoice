# Voice diagnostics implementation

Scope: repair credential/session failures and replace the AI settings route with
a guided diagnostic workspace. Preserve native/user changes and the money engine.

Visual reference: https://hackos.scaler.com/wispr/. Use its pale yellow #FFFFEB,
ink #1A1A1A, cobalt #0041CA, lavender #F0D7FF and quiet rule #E4E4D0. Use a solid dark #111510 introduction and lavender accents, matching the live hero
without copying its gradients or illustrations. Retain self-hosted Noto Sans and IBM Plex Mono for technical records. This scope overrides
the old khata palette on the diagnostics route only. Keep semantic money colors,
no gradients/glass/emoji/card grids, and minimum 48px targets.

Layout: a compact masthead, large left-aligned heading, a real four-step process,
a working column and a narrower connection/trace sidebar. On phones the sidebar
moves below the active step. Decoration is limited to a static voice-to-text
motif; no fake waveform or simulated activity.

1. Test the existing baseline, preserve unrelated work, create a feature branch.
2. Fix concurrent session bootstrap, expiration recovery and credential whitespace;
   separate provider/account/model/format/network failures with sanitized facts.
3. Add a no-credit local connection check and safe diagnostic report. Saving keys
   remains server-session-only. Never return upstream bodies or secrets.
4. Guide the user through Connect -> Transcribe -> Classify -> Review. Recording
   and upload remain memory-only; transcript classification is an explicit step.
   Dry-run previews reuse shared validation; hand-off uses the existing confirmed
   action flow without another model request.
5. Cover session races/expiry/redaction/provider failures and the complete browser
   flow, including blocked steps and no automatic intent requests after STT.
6. Verify root tests/typecheck/lint/build; inspect screenshots at desktop, 390x844
   and 360x800. Document what works and what needs live-account verification.
