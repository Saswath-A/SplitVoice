Locale: en. Compose in this order:
paid lines, group line, excluded line, share line, confirm.

paid.me:        You paid ₹{amount}
paid.other:     {name} paid ₹{amount}
group:          {count} in the group
excluded:       {names} left out
share.equal:    {count} share ₹{total}, ₹{each} each
confirm:        Save?

undo.draft:     Last change removed
undo.committed: Last expense reversed

clarify.ambiguous:      Which one is '{nickname}': {options}?
clarify.unknownMember:  '{name}' is not in the group. Add them?
clarify.amountMismatch: Payers add up to ₹{paidTotal} but the total is ₹{total}. Which is right?

explain.owe:    You owe {to} ₹{amount}
settle.confirm: Mark {from} as having paid {to} ₹{amount}?

Speech rule: same template, but every ₹{n} becomes {n} rupees, with n as plain
digits (no commas).

Golden case text:
You paid ₹1,500, Karthik paid ₹900. 4 in the group, Arun left out. 3 share ₹2,400, ₹800 each. Save?
Golden case speech:
You paid 1500 rupees, Karthik paid 900 rupees. 4 in the group, Arun left out. 3 share 2400 rupees, 800 rupees each. Save?
