# User & Audit Fields

> The four user and audit field types (user, created-by, updated-by and deleted-by) that reference accounts and record who did what.

A `user` field names one or more accounts, such as an assignee. Three audit fields record who created, updated or deleted a record, and Sovrium fills them itself.

```yaml
- { id: 1, name: assignee, type: user }
- { id: 2, name: created_by, type: created-by }
```

| Type         | Behaviour                                                             |
| ------------ | --------------------------------------------------------------------- |
| `user`       | Editable reference to a user. Single or multiple selection.           |
| `created-by` | Auto-set to the user who created the record. Read-only.               |
| `updated-by` | Auto-set to the user who last modified the record. Read-only.         |
| `deleted-by` | Auto-set to the user who soft-deleted the record. `NULL` when active. |

Wherever one is shown as text (a grid cell, a card, a drawer), it reads as the account's name, or its email when it has no name. Links, filters and editors keep the stored id.

## `user`

An editable reference to an account. It needs `auth` configured. `default: $currentUser` fills it with the signed-in person when a record is created without a value; the author can change it.

```yaml
- { id: 2, name: owner, type: user, default: $currentUser }
```

<!-- sovrium:options UserFieldSchema -->

:::details What erasing an account does to a record

- **Optional field**: it is cleared, and the record stays.
- **Required field, or part of the primary key**: the record is deleted for good with the account, trashed ones included. Her own export lists these records first.
- A record linking to a deleted one follows its relationship's `onDelete`: `cascade` deletes it, `set-null` clears the link. Under `restrict`, or with no `onDelete`, the erasure stops, changes nothing, and is tried again at the next sweep. Other accounts due at the same time are still erased.

:::

### Several people

`allowMultiple: true` holds a list of accounts, such as a crew. It is an array in the API, keeps its order, and holds each person once.

```yaml
- { id: 3, name: crew, type: user, allowMultiple: true }
```

Grids, cards and record sheets show each name in order and edit the list with a people picker. Filter it with `contains`: `{ field: crew, operator: contains, value: $currentUser.id }` lists the records naming the reader, in a `dataSource.filter`, the records API or an automation's `filter`.

:::details Several people: errors and upgrades

- A list naming an account that does not exist answers `400`, naming the field, and nothing is written.
- Erasing an account takes it out of every list; the others stay in order.
- A field an older version stored as one account becomes a one-person list on the first start.

:::

### Picking a person

A picker reads `GET /api/users/directory`, which lists people by name and avatar, never email, never an agent.

:::details When the directory answers `404` or `401`

- It answers a signed-in person only when the app gives her a reason to pick: a `user` field she may write on a table she may create or update in, presence shown to her role (see **Presence**), or a page listing the directory. Otherwise `404`, so an app with nothing to pick discloses nobody.
- A caller not signed in gets `401`.
- With `auth.scopeTables`, it lists only people who share a scope record with her, herself included. A person with no assignment sees nobody; an admin sees everyone.
- A picker for a field with `candidates` asks for that field only (`?table=<table>&field=<field>`) and gets its candidates. It answers `404` for a field she may not write, a field that is not a `user` field, or a table or field the app does not have.

:::

### Who may be picked

`candidates` names the roles whose accounts the field may hold, such as a project lead among engineers.

```yaml
- { id: 5, name: lead_engineer, type: user, candidates: { roles: [admin, engineer] } }
```

The picker offers only those people, and a write naming anyone else is refused with `400`.

:::details Candidates: held values, banned accounts and validation

- The picker narrows in a form and in a grid.
- The refusal holds on every road (the API, a form, an automation), names the field and writes nothing. It binds administrators too: it describes the business, not a permission.
- A record already naming someone who is no longer a candidate keeps her and shows her name. Saving it with the field unchanged is accepted; naming her anew is refused.
- A list naming one outsider is refused whole. A list keeping a held person while adding a candidate is accepted.
- Banned and deactivated accounts are never offered, with or without `candidates`, and cannot be newly named.
- Each role must be one the app has, built in or declared under `auth.roles`. Otherwise `sovrium validate` refuses the config, naming the table, the field and the role.

:::

## Authorship fields

`created-by`, `updated-by` and `deleted-by` are stamped from the signed-in session. The column name is yours: Sovrium finds them by `type`, so `author` works as well as `created_by`.

<!-- sovrium:options CreatedByFieldSchema -->

<!-- sovrium:options UpdatedByFieldSchema -->

<!-- sovrium:options DeletedByFieldSchema -->

```yaml
- { id: 2, name: author, type: created-by }
- { id: 3, name: updated_by, type: updated-by }
- { id: 4, name: deleted_by, type: deleted-by }
```

A write with no account behind it, such as a public form or an automation, reads `system`. A report filtering on `system` counts every unattended write together.

:::details Why a value you send is ignored

- A value sent for an authorship field is ignored and replaced from the session, on every road: `PATCH`, the edit form, a batch update, an upsert, an automation's record steps. What happens to a date sent for `created_at`, `updated_at` or `deleted_at` is on **Date & Time Fields**.
- An automation step that sets one still loads, but `sovrium start` and `sovrium validate` warn, naming the automation, step and field.
- The audit timestamps are matched by name, not type. Renaming one leaves Sovrium using its own column beside yours. See **Date & Time Fields**.

:::
