# MCP Configuration Tools

> The four read-only config tools every running server offers its admins, and the table names the server refuses because their tools would take a reserved name.

Use when the person asks: "can Claude read my app's settings?", "the server won't start: tool-name collision", "can I name a table config?", "why can't I call a table system_logs?".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
name: crm
tables:
  - id: 1
    name: config_backup # an ordinary table: only the exact name config is reserved
    fields:
      - { id: 1, name: label, type: single-line-text }
```

## Constraints on the four tools

- Every instance has exactly four: `{app}_config_read`, `{app}_config_validate`, `{app}_config_schema` and `{app}_config_status`. They are reads, offered to admins only. **Your Config over MCP** describes what each returns.
- `{app}_config_read` redacts declared secrets.
- `{app}_config_validate` reports problems without quoting the rejected value, except a name checked against a closed list, such as an unknown component `type`.
- They ignore `MCP_EXPOSE_INTERNALS`. With `auth.passkeys.requireForAdmin` on, they answer only an OAuth token authorised from a passkey session.

## Constraints refused at boot

- A table named `config` compiles to `{app}_config_read`, so the server refuses to start: `MCP tool-name collision: the table 'config' compiles to 'crm_config_read'…`. Rename the table.
- A table whose tool would take an admin read tool's name, such as `admin_automation_runs` with `list`, is refused the same way.
- Table names starting with `auth_` or `system_` are refused, judged on the stored name (`System Activity Logs` counts as `system_activity_logs`).
- Only exact names are reserved. `config_backup` and `admin_notes` are ordinary tables.
- These checks run only when the route mounts: `MCP_ENABLED=true` on the default transport.

## Prove it live

`sovrium start` with `MCP_ENABLED=true` and a table named `config` stops at boot naming `crm_config_read`; renamed `config_backup`, it starts and `tools/list` holds `crm_config_backup_list`.
