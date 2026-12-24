---
type: regex
weight: 2
target: mock_calls
pattern: '"tool"\s*:\s*"[^"]*studio_add_automation"[^\n]*"schedule"[^\n]*"if"'
match: contains
---

The reminder is one `add_automation` call on a schedule, saying which invoices with `if`.
