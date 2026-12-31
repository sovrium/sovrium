---
type: regex
weight: 2
target: mock_calls
pattern: '"tool"\s*:\s*"[^"]*studio_where_is"'
match: contains
---

The agent asks the app with `where_is` instead of guessing.
