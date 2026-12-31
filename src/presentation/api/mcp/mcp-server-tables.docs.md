# MCP Table Tools

> Which table tools a credential is offered, what a write tool takes, and what a client hears when it calls a tool it was not offered.

Use when the person asks: "Claude can't see my invoices table", "why can't the assistant add a client?", "hide the salary column from Claude", "Claude says tool not found".

## Operation

`set_access` decides what a client is offered, since table tools follow the table's and field's permissions:

```bash
sovrium op set_access --json '{"entity": "Employees", "field": "Salary", "can": "see", "who": "roles", "roles": ["admin"]}'
```

## Config

```yaml
auth: { strategies: [{ type: emailAndPassword }] }
tables:
  - id: 1
    name: employees
    fields:
      - { id: 1, name: full_name, type: single-line-text }
      - { id: 2, name: salary, type: currency, currency: EUR }
    permissions:
      read: authenticated
      update: [admin]
      fields: [{ field: salary, read: [admin] }] # a member's read tool omits it
```

## Constraints on which tools are offered

- List and read tools appear only where the credential's records list would answer.
- Write tools appear only where the table's `permissions` admit that write, for a viewer as for any role.
- A table the credential may neither read nor write offers no tool. A table held in an outside database offers none.
- A read-only API key or a read-only OAuth connection is offered only the tools that change nothing.
- The console tools (internals, configuration, admin reads) are listed to an OAuth connection only when it holds the `console` scope.
- Calling a tool the credential is not offered answers `-32601 Tool not found`, the same as a tool that does not exist.

## Constraints on fields

- A write tool names no field: it takes a `data` object, and field rules apply at call time.
- A read omits fields the caller may not read, and a write to such a field is refused.
- Roles are read as the records API reads them: custom roles, `group:` grants and assignment roles included. A key owned by an `editor` is an `editor` to your tables.

## Prove it live

Send `tools/list` with a member's key (**Connecting a Client**): it holds `{app}_employees_list` and no `{app}_employees_update`. Call `{app}_employees_list`: no row carries `salary`.
