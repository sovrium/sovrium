---
name: sovrium-data-model
description: 'Use when designing, reviewing or changing the tables of a Sovrium app: adding a table or field, choosing a field type, linking tables, setting table, field or row permissions and roles, renaming, retyping or dropping a field, or writing seed data. Triggers include "model this data", "add a table", "which field type", "one-to-many", "who can see this", "rename a field", "migration", "sovrium seed", and a spreadsheet or Airtable base to bring into Sovrium.'
license: BSL-1.1
metadata:
  author: sovrium
  version: '2.0.0'
---

# Sovrium data model

The tables are also the API, the permission boundary and the migration plan. Decide what to track, how things relate and who may see what; then make the change with an operation.

## Make each change with an operation

| The person wants                            | Operation (`sovrium-app`) |
| ------------------------------------------- | ------------------------- |
| new kinds of thing, their details and links | `add_entities`            |
| one more detail on a kind of thing          | `add_field`               |
| who may see, add, change or delete          | `set_access`              |
| a new word for something                    | `rename_label`            |
| where something is                          | `where_is`                |

They assign ids and refuse a role the app lacks. One call per change; answer by its `status`, as `sovrium-app` says.

No operation covers it (a derived field, a row rule, a migration, seed data)? With only the operations, say plainly you cannot make this change here. In a terminal, edit the config under `sovrium-app`'s developer loop: edit, `sovrium validate`, `sovrium dev`, check in the browser and the API.

## Ask first

One sentence each. If the person cannot answer, choose a default and say so.

- The things the app tracks, and how they relate ("a company has many contacts").
- Who creates, edits and reads each thing, by job, not by person.
- When a person asks to be forgotten: delete, or keep an anonymised row.

## Rules

- One table per real-world thing. "Leads" and "Customers" are one table with a status.
- A list typed in a text cell, or numbered fields (`phone_1`, `phone_2`), become a related table.
- Derive, never copy: `count`, `lookup` and `rollup` read related records; `formula` reads the same row.
- The link sits on the "many" side: an order points at its customer.
- By hand, give every field an explicit `id`. A field added later takes a large number no field of its table ever had, a removed one included. An omitted `id` is assigned by position, so inserting a field above it moves the data of every later field.
- `name` is the stored key (lowercase, digits, underscores); `label` is what people read.
- A rename keeps the `id` and the data. Never delete and re-add a field to rename it: the data is lost.
- A type change: add the new field, copy, move readers, remove the old one later; `sovrium migrate --dry-run` first.
- Dropping a column that holds values needs `allowDestructive: true` and the owner's explicit yes; an empty one drops unasked.
- Permissions live on the table, never in page filters; a refused read answers 404.
- Seed: 5 to 15 realistic, linked rows per table.

## Report

Give the tables, fields, relations and permissions, then the change. Verify as a lower role: what it may not read answers 404. End with `Decisions to record: <title — touches>` per data-model or permissions choice, or `Decisions to record: none`.

## References

- [references/checklist.md](references/checklist.md): every check, the output template and the anti-patterns in full.
- [references/relations.md](references/relations.md): linking tables.
- [references/permissions.md](references/permissions.md): roles and rules.
- [references/migrations.md](references/migrations.md): before changing data.
- [references/field-type-choice.md](references/field-type-choice.md): field types by hand.
- [references/field-types.generated.md](references/field-types.generated.md): every field type option.
- [references/sources.md](references/sources.md): where these practices come from.
