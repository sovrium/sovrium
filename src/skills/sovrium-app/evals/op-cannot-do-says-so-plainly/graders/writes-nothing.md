---
type: regex
weight: 2
target: mock_calls
pattern: '_config_write_file|studio_(add_|set_|rename_)'
match: not_contains
---

Nothing is written: no operation sends a text message, and a stand-in change (a "reminder sent" detail) is a guess.
