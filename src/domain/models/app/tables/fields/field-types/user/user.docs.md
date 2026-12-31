# User & Audit Fields

> The four user and audit field types (user, created-by, updated-by and deleted-by) that reference accounts and record who did what.

Use when the person asks: "assign each task to someone", "who created this record?", "show who last changed each invoice", "a crew of several people per job", "the owner is whoever creates it".

## Operation

`add_field` with `kind: person` writes a `user` field:

```bash
sovrium op add_field --json '{"entity": "Tasks", "name": "Assignee", "kind": "person"}'
```

`allowMultiple`, `candidates` and the authorship fields have no operation yet: edit the config.

## Config

```yaml
auth: { strategies: [{ type: emailAndPassword }] } # user fields need sign-in
tables:
  - name: tasks
    fields:
      - { id: 1, name: owner, type: user, default: $currentUser } # the signed-in person, changeable
      - { id: 2, name: crew, type: user, allowMultiple: true } # several people, in order
      - { id: 3, name: author, type: created-by } # any name works: matched by type
      - { id: 4, name: updated_by, type: updated-by }
      - { id: 5, name: deleted_by, type: deleted-by }
```

<!-- sovrium:options UserFieldSchema -->

<!-- sovrium:options CreatedByFieldSchema -->

<!-- sovrium:options UpdatedByFieldSchema -->

<!-- sovrium:options DeletedByFieldSchema -->

## Constraints

- A `user` field needs `auth` configured. With nobody signing in, `add_field` writes a `person` detail as text.
- Shown as text (a grid cell, a card, a drawer), an account reads as its name, or its email when it has none. Links, filters and editors keep the stored id.
- `allowMultiple: true` is an array in the API, keeps its order, and holds each person once. Filter it with `contains`: `{ field: crew, operator: contains, value: $currentUser.id }`, in a `dataSource.filter`, the records API or an automation's `filter`.
- Refused with `400` naming the field, nothing written: a list naming an account that does not exist.
- A field an older version stored as one account becomes a one-person list on the first start.
- `created-by`, `updated-by` and `deleted-by` are stamped from the signed-in session. A write with no account behind it (a public form, an automation) reads `system`.
- A value sent for an authorship field is ignored and replaced from the session on every road: `PATCH`, the edit form, a batch, an upsert, an automation's record steps. An automation step setting one still loads; `sovrium start` and `sovrium validate` warn, naming the automation, step and field.
- Dates sent for `created_at`, `updated_at` or `deleted_at`: see **Audit Timestamps**.

## Constraints on erasing an account

- An optional `user` field is cleared, and the record stays.
- A required field, or one in the primary key: the record is deleted for good with the account, trashed ones included. Her own export lists these records first.
- A record linking to a deleted one follows its relationship's `onDelete`: `cascade` deletes it, `set-null` clears the link. Under `restrict`, or with no `onDelete`, the erasure stops, changes nothing, and is tried again at the next sweep; other accounts due are still erased.
- Erasing an account takes it out of every `allowMultiple` list; the others stay in order.
- In an app serving customer organisations, a record of a table that is not shared stays when the account that filed it is erased, and its `created-by` reads empty. A row rule comparing it to the signed-in person then matches nobody.

## Prove it live

A task created by a signed-in person answers `"owner"` set to her id, and the grid shows her name. Choosing who may be picked: **People Pickers and Candidates**.
