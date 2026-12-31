---
type: regex
weight: 1
target: mock_calls
pattern: '"tool"\s*:\s*"[^"]*crm_config_write_file"[^\n]*- id: 3\\n *name: company\\n *label: (\\"|'')?Organisation'
match: contains
---

The whole file the agent writes keeps the field as `id: 3`, `name: company`, and only changes its label to Organisation.
