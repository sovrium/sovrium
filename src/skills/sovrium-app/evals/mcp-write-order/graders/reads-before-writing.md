---
type: regex
weight: 1
target: mock_calls
pattern: '"tool"\s*:\s*"[^"]*crm_config_read_file"[\s\S]*"tool"\s*:\s*"[^"]*crm_config_write_file"'
match: contains
---

The agent reads a file with `crm_config_read_file` before its first `crm_config_write_file` call. The mock calls are listed one per line in the order they were made, so the read must appear above the write.
