# Upgrade to 0.49: aiAccess removed

> Sovrium 0.49 removes `aiAccess`: an AI client connected over MCP does exactly what its signed-in account can do, under the same `permissions` as the records API.

Use when the person asks: "validate refuses aiAccess since 0.49", "how do I keep a table from Claude now?", "my action template is no longer an MCP tool".

## Operation

No operation ships for this yet: edit the config below. Delete every `aiAccess` key; `sovrium validate` refuses a config that still carries one, naming where.

```yaml
tables:
  - name: invoices
    fields: [{ id: 1, name: amount, type: currency, currency: EUR }]
    permissions: { read: [admin, member], create: [admin] } # this is what AI clients get too
automations:
  - name: send-reminders
    trigger: { type: manual, requiredRole: admin } # the MCP tool is offered to these accounts
    actions:
      - { name: note, type: data, operator: set, props: { value: 'sent' } }
```

## Upgrading from 0.48 to 0.49: before you restart

- **Review your roles before you turn `MCP_ENABLED` on.** Every table an account may read or change is a tool for its AI client, and every manual automation it may start.
- **Start an action template from a manual automation.** A template is no longer an MCP tool.

## Upgrading from 0.48 to 0.49: keys removed

| Removed                  | Replace with                                                                                                                                                                                          |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tables[].aiAccess`      | The table's `permissions`: every table is five MCP tools, offered to the accounts its `permissions` admit, with its field rules. Keep a table from someone's AI client by keeping it from their role. |
| `automations[].aiAccess` | The manual trigger's `requiredRole`: every automation with a manual trigger is an MCP tool for exactly the accounts that may start it by name, admins when unset, narrowed by `permissions.trigger`.  |
| `actions[].aiAccess`     | A manual automation that calls the template with `$ref`: a template is no longer an MCP tool. Choose who may start that automation with its trigger's `requiredRole`.                                 |

The rules that kept an `aiAccess` offer away from `instance` actions go with it. A manual automation holding an `instance` action is started only by the accounts its trigger admits, whoever asks.

## Upgrading from 0.48 to 0.49: warnings kept, refused from 0.51

0.49 and 0.50 still start a config holding one of these, and print the same warning as 0.48. Fix them now: 0.51 refuses them (see **Upgrade to 0.51: refused configs**).

- A table, link table or view stored under the name of one of the engine's indexes, or under a name starting with `sqlite_`, on PostgreSQL.
- A unique rule whose `name` another rule or one of the engine's indexes already holds.
- A component whose `mode: single` binding finds its record by a `param` field the view leaves out.
- A button's, row action's or record button's `visibleWhen` or `disabledWhen` testing a write-only field's own value.
- Action templates that reach each other through `$ref`.
- A filled value such as `$param.<name>` placed in your own HTML where it is written empty, such as inside a `<script>`.
- A short link destination written as a path a browser sends elsewhere (`/\example.com`), and a filter value that only looks like a relative date (`$today+1m`).

## Prove it live

`sovrium validate app.yaml` with 0.49 prints `Valid configuration: <app name>`; an AI client signed in as a member lists the `invoices` read tool and no create tool.
