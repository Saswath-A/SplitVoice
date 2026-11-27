1. Money is whole paise (1 rupee = 100 paise). INR only.
2. Uneven splits use largest-remainder. The extra paisa goes to the first
   member in the member list.
3. "Split equally" means all group members minus excluded ones.
4. Tax, service charge and tip are split in proportion to each person's
   pre-tax item total.
5. Delete = a reversal entry. Nothing is erased.
6. "Me" = the selected member.
7. Payers' amounts must add up to the total, or the command is rejected.
8. A nickname matching two members is ambiguous: ask, never guess.
9. Undo: if a draft is open, revert the last draft change; otherwise reverse
   the last committed expense.
10. Debt simplification is a greedy heuristic (state this in the UI docs).
11. Local-first. All data lives in IndexedDB on the device. No hosted server, no accounts.
12. The event log is the source of truth. Export = the log as JSON. Import = replay,
    then verify balances. A Backup screen is required.
13. On first run, request persistent storage and show the result.
14. The network is used only for AI calls (Phase D), through a local proxy.
15. Each group has a version number. A write with a stale version is rejected
    (this protects against two tabs open at once).
16. Import = replace only, no merge. Require confirmation, and offer to export the
    current data first. Validate and replay before replacing anything.
17. The typed utterance box has no grammar or regex parser. Text goes to a
    ParserAdapter. Until Phase D the adapters are mock-fixture and scripted.
18. Read aloud uses browser speechSynthesis on the templated read-back string.
    If no voice for that language is installed, show the text and say so.
19. Read-back and UI are English only for the prototype. Templates and UI strings
    are locale-keyed so Tamil/Hindi can be added later.
20. Each template yields {text, speech}. text uses ₹ and en-IN grouping (₹1,500).
    speech uses plain digits and the word "rupees" (1500 rupees), because TTS
    engines misread commas and the ₹ symbol.
21. The prototype eval runs English cases only. Each fixture carries a "lang"
    field. Tanglish/Hinglish cases stay in the file and are skipped for now.
