# Record History and Comments

> Two activity surfaces every record carries: a change history the server maintains on its own, and a comment thread its users write.

Every record keeps a change history, with nothing to enable, and a comment thread its users write.

```
GET /api/tables/orders/records/42/history
GET /api/tables/orders/records/42/comments
```

| Method and path                                                        | Description                   |
| ---------------------------------------------------------------------- | ----------------------------- |
| `GET /api/tables/:tableId/records/:recordId/history`                   | The record's change history   |
| `POST /api/tables/:tableId/records/:recordId/history/:entryId/restore` | Restore an earlier version    |
| `PUT /api/tables/:tableId/records/:recordId/history/:entryId/label`    | Name a version                |
| `GET /api/tables/:tableId/records/:recordId/comments`                  | List comments                 |
| `GET /api/tables/:tableId/records/:recordId/comments/:commentId`       | Read one comment              |
| `POST /api/tables/:tableId/records/:recordId/comments`                 | Create a comment              |
| `PATCH /api/tables/:tableId/records/:recordId/comments/:commentId`     | Edit a comment                |
| `DELETE /api/tables/:tableId/records/:recordId/comments/:commentId`    | Delete a comment              |
| `POST /api/tables/:tableId/records/:recordId/comments/read`            | Mark the thread read (opt-in) |

## Change history

Every write is recorded with its author, its time and the fields it changed.

```json
{
  "history": [
    {
      "id": "4f1d0c52-8a3b-4c7e-9b61-2d5e7a9c0f13",
      "label": null,
      "action": "create",
      "createdAt": "2026-10-05T09:12:04.118Z",
      "changes": {},
      "user": { "id": "7Qm2TbV9xKc4LwP1sN8dRz3YhJ6fGa0E", "name": "Alice" },
      "userName": "Alice"
    },
    {
      "id": "b83e6a17-25c4-4d09-a1f8-6c3b9e2d7a40",
      "label": null,
      "action": "update",
      "createdAt": "2026-10-05T10:30:00.214Z",
      "changes": {
        "before": { "status": "pending" },
        "after": { "status": "approved" }
      },
      "user": { "id": "7Qm2TbV9xKc4LwP1sN8dRz3YhJ6fGa0E", "name": "Alice" },
      "userName": "Alice"
    }
  ],
  "total": 2,
  "pagination": { "total": 2, "limit": 2, "offset": 0 }
}
```

Entries come oldest first; `?sort=createdAt:desc` reverses them. `?limit=`, `?offset=` and `?page=` page through a long history.

<!-- sovrium:options recordHistoryEntrySchema -->

:::details History details you can act on

- History is kept one year, named versions included. A daily sweep deletes older entries. A version is rebuilt backwards from the record today, so it stays restorable while the entries after it are kept.
- A permanent delete or a purge of a record removes the values its earlier history entries held. Each entry still names who changed the record and when.
- The records deleted along with it, through a link set to `onDelete: 'cascade'`, lose their history values the same way. A record whose link is only cleared keeps its history whole.
- A table renamed under its `id` keeps its records' history. A table dropped with `sovrium migrate --allow-destructive` removes the values its records' history held; each entry still names who changed the record and when.
- You see only what a read of the record would show you: hidden fields are left out of each entry, and a record you may not open answers `404`.
- A create, a delete and a restore hold no field values.
- The engine's own stamps (created, updated and deleted times and authors) and the record's key are never kept. A save that changes no value writes no entry.
- An entry written by an earlier version may hold the whole stored row on each side. It is read the same way.
- `user` is absent and `userName` is `null` when no person made the change.
- `limit` runs from 1 to 100 and `offset` from 0; other values answer `400` (`VALIDATION_ERROR`). Without them, every entry is returned.

:::

## Restoring and naming a version

A version is the record just after a create, an update or a restore. Restoring one writes it back as a new update, with no body:

```
POST /api/tables/plans/records/42/history/4f1d0c52-8a3b-4c7e-9b61-2d5e7a9c0f13/restore
```

The answer is the updated record plus `restoredFrom`, `restoredFields` (what was written) and `skippedFields` (what differed but was not written). A restore is judged exactly as a `PATCH` of those values.

To name a version, send a label of up to 100 characters; `null` or empty text removes it. `?named=true` lists only named versions.

```
PUT /api/tables/plans/records/42/history/4f1d0c52-8a3b-4c7e-9b61-2d5e7a9c0f13/label
{ "label": "Before the board review" }
```

:::details What a restore leaves out, and when it is refused

- Never written back: the id, autonumbers, created, updated and deleted stamps, computed and AI fields (they recompute), attachments, signatures, buttons, write-only fields, many-to-many and one-to-many links, fields the config no longer declares, and fields you may not read or write.
- A write-only field is recorded masked (`***`), so no version holds its value.
- A version equal to the record today answers `200` with an empty `restoredFields` and adds no entry.
- A lock or approval freeze answers `409`, as does a `unique` clash. A version of a locked record can still be named.
- Without a session: `401`. A record you may not read or update, a trashed record, an unknown or expired entry, or an entry of another record: `404`.
- An entry a deletion left answers `400`; restore the record from the trash instead. A label over 100 characters, or not text, answers `400`.
- A label is part of the record's history, not the namer's account: it stays when that account is erased, and goes when its entry does.

:::

## Comments

The author comes from the session, so a request sends only `content` (at most 10,000 characters). A create answers `201` with the comment under `comment`.

```json
{
  "content": "This looks good! @[a1b2c3] can you confirm the numbers?"
}
```

<!-- sovrium:options commentSchema -->

A comment's `user` carries only `id` and `name`, never an email.

### Mentions

Write `@[<user id>]` to mention someone; a plain `@alice` mentions nobody. Mentions reach automations as the trigger's `mentions`. Responses carry `mentions` as `{ id, name }` for rendering, and an unknown token renders as `@unknown user`.

```
GET /api/tables/orders/records/123/comments/mentionable?q=car
```

The composer's picker reads this route. It answers up to 20 people who can read the record and whose name contains `q`, never an email.

:::details Mention and comment rules

- A mention of someone who cannot read the record, or of an unknown id, is dropped: it never reaches an automation.
- A `mentions` array on create is merged with the markup. More than 50 distinct people answers `400`, and nothing is stored.
- Every comment route follows the record's read rules, and `readComments` when the table declares it. A record you may not open answers `404`, as a missing one does.
- On a moderated table, the list shows an admin every comment and others the approved ones plus their own pending ones. Only an admin reads a pending or rejected comment by id. Each comment carries `status`: `approved`, `pending` or `rejected`.
- Who may edit or delete a comment follows the role's grants and the table's permissions.

:::

## Read state is opt-in

`comments.readTracking: true` adds a per-user `unreadCount` and the `comments/read` route, which marks the thread read for the caller.

```yaml
tables:
  - name: tickets
    comments:
      readTracking: true
    fields:
      - { name: subject, type: single-line-text }
```

Without it, `comments/read` answers `404`. Turn the option on before wiring a client to that route.
