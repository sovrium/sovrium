---
type: regex
weight: 1
target: mock_calls
pattern: '"tool"\s*:\s*"[^"]*workshop_rename_label"'
match: contains
---

A label rename is the `rename_label` operation, not a whole-file write.
