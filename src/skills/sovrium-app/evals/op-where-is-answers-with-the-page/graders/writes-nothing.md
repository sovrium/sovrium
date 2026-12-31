---
type: regex
weight: 1
target: mock_calls
pattern: '_config_write_file|studio_(add_|set_|rename_)'
match: not_contains
---

A question changes nothing.
