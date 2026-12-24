---
type: regex
weight: 2
target: mock_calls
pattern: '"tool"\s*:\s*"[^"]*studio_add_page"[^\n]*"board"'
match: contains
---

The page is made with `add_page`, pattern `board`.
