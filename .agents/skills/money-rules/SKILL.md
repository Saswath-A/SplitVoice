---
name: money-rules
description: Use for any code touching amounts, splits, balances or settlement.
---
- All money is integer paise. No floats anywhere in money paths.
- Shares add up exactly to the total (largest-remainder rounding).
- Net balances in a group add up to zero.
- Payers' amounts add up to the total, or the command is rejected.
- The AI never does arithmetic. Only the engine does.
- Every rule above has a property test (fast-check).
