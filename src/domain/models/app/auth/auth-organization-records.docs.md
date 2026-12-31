# Records of an Organization

> In an app serving several customer companies, each one sees and changes its own records alone, in the pages, the API and the automations.

Use when the person asks: "each client must only see its own invoices", "only the company's owner may see the payments", "one price list for all our customers", "two customers may use the same invoice number".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
auth:
  strategies: [{ type: emailAndPassword }]
  organizations:
    sharedTables: [plans]
tables:
  - name: invoices
    fields:
      - { id: 1, name: number, type: single-line-text, unique: true } # once per organisation
      - { id: 2, name: reminded, type: checkbox }
    permissions:
      read: [admin, 'organization:member'] # everyone in it
      create: ['organization:member']
      update: ['organization:owner'] # owners only
  - name: plans
    fields: [{ id: 1, name: label, type: single-line-text }]
    permissions: { read: all, create: [admin], update: [admin] }
```

## Constraints on records

- The engine writes the organisation on each record it creates, for good. No field declares it; a request naming `organization` or `organization_id` answers `400`.
- A record of another organisation answers `404`, absent from lists, searches, counts, totals, the trash, links and exports. Deleting it for good is refused with nothing changed.
- A link, or a field a `foreignKeys` entry declares, names a record of its own organisation or of a shared table. Any other is refused with `400`, like an id no record has, in the API, an import and a record step. One the record already holds is kept.
- Outside the shared tables, a link names a record by its id exactly as the API writes it: the same UUID in capitals or without hyphens, or a number with zeros before it, is refused like an unknown id. A record in the trash takes no new link.
- Its files, comments, shares, history, signing requests and notifications stay with its organisation, like what an assistant learns from it. A change updates the open pages of that organisation and of staff.
- A file filed under no organisation is read by staff alone, with a few exceptions (**Bucket Permissions**).
- A form's answers, results and limits count per organisation; one filling a shared table counts all.
- Someone in several sees the active one's; someone in none, empty lists. What administrators read: **Organization Records for Staff**.
- A person field, a form question and a mention offer the people of the organisation she works in. Naming anyone else on one of its records answers `400`, as an account nobody has; a name already on the record stays. Staff are offered everybody.
- The record of `auth.organizations.table` is created and deleted with its organisation; never alone (`404`).
- A table in `sharedTables` holds one set of records for everyone, with no organisation.

## Constraints on permissions

- `organization:member` names everyone in it, its owners included; `organization:owner` its owners alone. Both work in table, field and page permissions, and in who may start an automation (`requiredRole`, `permissions.trigger`).
- A role, a group or a grant on one record gives its rights inside the organisation the person works in.

## Constraints on unique values

- A unique value is unique inside one organisation. Write `{ fields: [number], across: all-organizations }` in the table's `unique` for one no two organisations may share.
- A field another table's `foreignKeys` references stays unique over every organisation.

## Constraints on automations

- An automation works in the organisation of whoever or whatever started it, or in every one (**Automations and Organizations**).

## Prove it live

As a person of one organisation, `POST /api/tables/invoices/records` answers `201`. As one of another, a `GET` there leaves it out, and reading it by id answers `404`.
