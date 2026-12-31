# Server Mode

> What becomes a tool once the server runs, how each tool is named and titled, and the risk hints a client reads before deciding whether to ask its user first.

Use when the person asks: "what can Claude do in my app?", "which of my tables can the assistant see?", "why does Claude ask before deleting?", "what is the tool called for my deals?".

## Operation

`set_access` decides which tools an account is offered, since every table tool follows the table's permissions:

```bash
sovrium op set_access --json '{"entity": "Contacts", "can": "add", "who": "roles", "roles": ["admin", "member"]}'
```

## Config

```yaml
auth: { strategies: [{ type: emailAndPassword }] }
tables:
  - id: 1
    name: contacts
    fields:
      - { id: 1, name: full_name, type: single-line-text }
    permissions:
      read: authenticated
      create: [admin, member] # a viewer's client lists and reads, never creates
```

The operator still turns the server on with `MCP_ENABLED=true` (**MCP Overview**). A member's client here lists, reads and creates contacts; a viewer's only lists and reads them.

## Constraints on what becomes a tool

- User tables: `{app}_{table}_{op}`, to read, list, create, update and delete records, under the same `permissions` as the records API. An AI client does what its account can do.
- Manual automations: `{app}_automation_{name}`, to start an automation with a manual trigger (**MCP Automation Tools**).
- Admin internals: `{app}_auth_*` and `{app}_system_*`, read-only views of auth and system tables, newest first and filterable, admin role only (**MCP Admin Internals**).
- Configuration: `{app}_config_*`, read-only views of the config, its findings, its schema and its run state, admin role only (**MCP Configuration Tools**).
- Admin reads: `{app}_admin_*`, the admin API's own reads, automation run history first; admin role only, audited (**MCP Admin Reads**).

## Constraints on names and titles

- A table name keeps its capitals and hyphens; any other character becomes `_`: `Open Deals` in an app named `crm` gives `crm_Open_Deals_list`. The app name drops a leading `@` the same way: `@acme/sales` gives `acme_sales_…`.
- A tool name is at most 64 characters. A longer one is cut and ends in a short hash of the full name followed by its operation, the same on every start.
- Each tool has a title a client shows a person: `List Open Deals`, an automation's own `label` (else its name as words, `Archive record` for `archive-record`), `Console: list the audit log` for a console read.
- Titles are in the app's default language, renamed under `sovrium.mcpTool.*` in `languages.translations`.

## Constraints on risk hints

They follow what the tool does; no config value changes them.

| Tool                | `readOnlyHint` | `destructiveHint` | `idempotentHint` |
| ------------------- | -------------- | ----------------- | ---------------- |
| list, read          | `true`         | `false`           | `true`           |
| create              | `false`        | `false`           | `false`          |
| update, delete      | `false`        | `true`            | `true`           |
| a manual automation | `false`        | `true`            | `false`          |

Every admin read tool is marked read-only and idempotent.

## Prove it live

Send `tools/list` with a member's API key, then with a viewer's (**Connecting a Client**): the member's list holds `{app}_contacts_create`, the viewer's does not.
