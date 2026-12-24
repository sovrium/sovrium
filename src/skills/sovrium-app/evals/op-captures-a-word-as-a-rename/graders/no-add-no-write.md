---
type: regex
weight: 1
target: mock_calls
pattern: '_config_write_file|studio_add_'
match: not_contains
---

Nothing is added and no file is written by hand: a word is a rename.
