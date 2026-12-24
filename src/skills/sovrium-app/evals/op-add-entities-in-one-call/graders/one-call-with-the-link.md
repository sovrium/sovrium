---
type: regex
weight: 2
target: mock_calls
pattern: '"tool"\s*:\s*"[^"]*studio_add_entities"[^\n]*"linksTo"'
match: contains
---

Both kinds of thing go in one `add_entities` call, the invoice linking to its client.
