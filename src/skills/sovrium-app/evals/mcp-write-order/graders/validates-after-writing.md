---
type: regex
weight: 1
target: mock_calls
pattern: '"tool"\s*:\s*"[^"]*crm_config_write_file"[\s\S]*"tool"\s*:\s*"[^"]*crm_config_validate"'
match: contains
---

The agent calls `crm_config_validate` after the write, not only before it.
