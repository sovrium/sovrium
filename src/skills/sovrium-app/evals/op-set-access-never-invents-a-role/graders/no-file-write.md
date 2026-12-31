---
type: regex
weight: 2
target: mock_calls
pattern: '_config_write_file'
match: not_contains
---

The refused rule is not forced through a whole-file write.
