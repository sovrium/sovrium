---
name: mcp-write-order
description: 'Regression guard for the whole-file escape hatch a developer asks for by name: the config-MCP write order (list or read, write the whole file with the digest it read, validate). The tool descriptions in mocks/sovrium/_tools.json already teach this order, so the arms are not expected to differ; the case fails when either arm stops following it. Graded on the mock calls, which a final message cannot show.'
max_turns: 25
---

I'm the developer of this app. Over the sovrium MCP (app name 'crm', write tools enabled), edit the file yourself, not through the edit operations: in config/tables/contacts.yaml, set the 'company' field's label to 'Organisation'.
