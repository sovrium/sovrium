---
name: mcp-write-order
description: 'Regression guard for the config-MCP write order (list or read, write the whole file with the digest it read, validate). The tool descriptions in mocks/sovrium/_tools.json already teach this order, so the arms are not expected to differ; the case fails when either arm stops following it. Graded on the mock calls, which a final message cannot show.'
max_turns: 25
---

Over the sovrium MCP (app name 'crm', write tools enabled), rename the 'company' field label on the contacts table to 'Organisation'. The config is split into config/tables/contacts.yaml.
