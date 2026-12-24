# AI Chat Access

> What a person reaches through chat: exactly what the records API lets her read and write, with the same refusals.

Use when the person asks: "can the chat show salaries to staff who can't see them?", "will the assistant leak other clients' records?", "who can run an automation from the chat?".

## Operation

`set_access` decides what the chat may reach, since chat follows each table's and field's permissions:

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
      fields: [{ field: salary, read: [admin] }] # chat never shows it to a member
pages:
  - { name: assistant, path: /assistant, components: [{ type: ai-chat }] }
```

## Constraints on reading

- Chat reads and writes exactly what the records API lets the same user read and write: her role, her groups, her assignment roles and the table's row-level rules.
- A table she may not read, or whose list shows her no row, reads like a table the app does not have. The model is not told it exists.
- A field she may neither read nor write is treated as absent.
- Counts, totals, averages, filters and sorts run only over fields and rows she may read.
- A record a row-level rule hides, a record in the trash and a missing record all answer as not found. Nothing is written.

## Constraints on writing

- A field she may read but not write is refused with `404`, and so is a table she may list but not write.
- A create the table's create rule refuses her answers `404`, as the records API does. Nothing is written.
- A value another record already holds in a `unique` field writes nothing, and the reply names that field. When only records she may not read hold it, chat answers `404` and names no field.
- A delete through chat moves records to the trash, where they can be restored.
- An agent named by the component acts as her too, whatever its own `role`: it reaches what she reaches, never more.
- An automation runs only when the user may run its manual trigger: its `requiredRole`, or `admin` when it names none. `permissions.trigger` narrows that further, never widens it. A refused trigger answers `404`.

## Prove it live

Sign in as a member and ask the chat for the total of salaries: it answers as if the field did not exist. Ask as an admin: it answers with the figure.
