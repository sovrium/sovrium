# Security Model: Read and Write Checks

> The four checks every read runs and the checks every write runs, on every door the data can be reached through, and how two writes to one record are settled.

Use when the person asks: "can someone change a record to give it to another team?", "could a hidden field leak through a filter?", "does the AI chat respect permissions?", "do automations bypass the rules?".

## Operation

`set_access` sets the role gate of a table or one field (`{ entity: Employees, field: Salary, can: see, who: roles, roles: [admin] }`). Row rules have no operation yet: edit the config below.

## Config

```yaml
auth: { strategies: [{ type: emailAndPassword }] }
tables:
  - name: employees
    fields:
      - { id: 1, name: name, type: single-line-text }
      - { id: 2, name: salary, type: currency, currency: EUR }
    permissions:
      read: authenticated
      fields: [{ field: salary, read: [admin], write: [admin] }]
```

## What a read checks

1. **The table's role gate.** `permissions.read` must admit the caller's role, groups or assignments. Otherwise the table answers as if it did not exist.
2. **The row rule.** `rowLevelPermissions.read.when` becomes part of the query, so an excluded row is never fetched.
3. **The trash.** Soft-deleted rows stay out unless the caller asks for the trash and may see it.
4. **The fields.** Only fields the caller may read are returned, filtered, grouped or counted, so a hidden field cannot leak through a filter.

A row outside these checks answers `404`, like a row that does not exist.

## What a write checks

- The same role gate for its operation, then:
- **Create**: the new row, defaults included, must satisfy `rowLevelPermissions.create.when`.
- **Update**: the row must pass the `read` and `write` rules before the change, and the `write` rule after it, so nobody can hand a record to a scope that is not theirs.
- **Delete and restore**: the row must pass the `read` and `delete` rules. A restore is judged on the row in the trash.
- **Every write**: fields the caller may not write are refused, values are validated, rich text is cleaned, and authorship fields are stamped by the engine.
- A refused write answers `404` and changes nothing. A table that requires a session answers a visitor `401`.
- A table's `rules` are judged on the record as it stands when the write lands. An update whose record changed in between is refused with `409`, and nothing is written. Upserts and restores are judged the same way, and a batch restore or upsert that one rule refuses writes no row at all.

## The same rule on every door

- The records API with its batches, exports and figures; pages and their lists, boards, calendars and record pages; hosted forms and their relationship choices; real-time subscriptions; search and the command palette; MCP tools; the AI chat; and an automation a person starts by hand, which writes as that person.
- An automation nobody started (a schedule, a webhook, a record event, a form submission) acts for the app and is not narrowed by any reader's rules. It does what your config says.

## Prove it live

`sovrium check app.yaml --as member` prints `Salary is hidden from them`; a member's record read carries no `salary`.
