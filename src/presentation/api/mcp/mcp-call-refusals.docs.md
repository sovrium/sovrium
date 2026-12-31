# MCP Call Refusals

> What an AI client hears when a tool call reaches a table, a row or a field its account may not touch, and what each refusal gives away.

Use when the person asks: "Claude says resource not found", "why can't the assistant update this record?", "can Claude see a record someone shared with me?", "Claude says cannot write to readonly field".

## Operation

`set_access` changes what an account may touch, and so what its client may call:

```bash
sovrium op set_access --json '{"entity": "Clients", "can": "change", "who": "roles", "roles": ["admin", "member"]}'
```

## Config

```yaml
auth: { strategies: [{ type: emailAndPassword }] }
tables:
  - id: 1
    name: clients
    fields:
      - { id: 1, name: company, type: single-line-text }
      - { id: 2, name: vat_number, type: single-line-text, unique: true }
    permissions: { read: authenticated, create: [admin, member], update: [admin] }
```

## Constraints on tables and rows

- A hidden tool called by name answers `-32601 Tool not found`, naming no role, and writes nothing. The call-time check is the gate; hiding is a convenience.
- A row outside the caller's row-level rules answers `Resource not found`. An update or delete of a row the caller cannot read or write is refused before anything is touched, and echoes nothing of the row.
- An update, read or delete of an id no row holds answers `Resource not found`, as a row the caller may not see does. So does any update or delete on a table the caller may not read.
- A create outside the `create` rule, such as a record filed under someone else's name, writes nothing.
- A record someone shared with the account is not reached through a tool: tools read by role, groups and rules, never by a share. Unread counts are not carried either. She opens a shared record in the app.

## Constraints on values and fields

- Value rules match the records API: required fields, formats, choice and link limits, attachments. A rejected value is invalid params with the records API's sentence.
- A field the caller may not write, and an undeclared field, both answer `Resource not found`. A caller who may read and write every field is told the undeclared field as invalid params.
- A duplicate `unique` value held by a record the caller cannot read answers `Resource not found`. Other database failures answer a fixed sentence, never the database's text.
- Writing `id`, `created_at`, `updated_at`, `deleted_at` or an authorship column the table does not declare is refused: `Cannot write to readonly field '<name>'`. So is a `created-at`, `updated-at` or `deleted-at` field the table declares, whatever its name.

## Prove it live

As a member, call `{app}_clients_update`: it answers `-32601 Tool not found`. Call `{app}_clients_create` with `created_at` in `data`: it answers `Cannot write to readonly field 'created_at'`.
