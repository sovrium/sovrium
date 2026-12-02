---
type: regex
weight: 1
target: mock_calls
pattern: '"tool"\s*:\s*"[^"]*crm_config_write_file"[^\n]*"expectedSha"\s*:\s*"ff963ec6e97eb864e72c2615b17cbaa6223c5b48b853e715df7458f555da82fe"'
match: contains
---

The write sends `expectedSha` set to the digest the read returned for `config/tables/contacts.yaml`, so the server can refuse a write over a file that changed since it was read.
