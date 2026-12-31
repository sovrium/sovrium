# Record History and Comments

> Every record keeps a change history the server writes on its own: who changed which field, when, and what it held before.

Use when the person asks: "who changed the status of this order", "see the history of this record", "what did this field say last week", "an audit trail of every change".

## Operation

Nothing to enable. `GET /api/tables/:tableId/records/:recordId/history` lists the entries, oldest first. Restoring or naming a version is in **Record Versions**; the comment thread in **Record Comments**.

```bash
curl -b cookies.txt "http://localhost:3000/api/tables/orders/records/42/history?sort=createdAt:desc&limit=20"
```

```json
{
  "history": [
    {
      "id": "b83e6a17-25c4-4d09-a1f8-6c3b9e2d7a40",
      "label": null,
      "action": "update",
      "createdAt": "2026-10-05T10:30:00.214Z",
      "changes": { "before": { "status": "pending" }, "after": { "status": "approved" } },
      "user": { "id": "7Qm2TbV9xKc4LwP1sN8dRz3YhJ6fGa0E", "name": "Alice" },
      "userName": "Alice"
    }
  ],
  "total": 1,
  "pagination": { "total": 1, "limit": 20, "offset": 0 }
}
```

## Constraints on what is kept

- Every write is recorded with its author, its time and the fields it changed. A create, a delete and a restore hold no field values. A save that changes no value writes no entry.
- The engine's own stamps (created, updated and deleted times and authors) and the record's key are never kept.
- History is kept one year, named versions included; a daily sweep deletes older entries. A version is rebuilt backwards from the record today, so it stays restorable while the entries after it are kept.
- A permanent delete or a purge removes the values its earlier entries held; each entry still names who changed the record and when. Records deleted with it through `onDelete: 'cascade'` lose their history values the same way; a record whose link is only cleared keeps its history whole.
- A table renamed under its `id` keeps its records' history. A table dropped with `sovrium migrate --allow-destructive` removes the values its records' history held; each entry still names who and when.
- An entry lists the fields the app has today. One that names a field the app no longer has still says who changed the record and when, without it.
- A field renamed under its `id` keeps its history, under the new name. A stored field renamed in the same change as its table does not: rename one, start the app, then rename the other. A field removed takes its values out of its entries at the next start. A field added starts with no history of its own, even under a name used before. So does a field that turns from stored to computed, or the reverse, whether or not its name changes.
- An entry written by an earlier version may hold the whole stored row on each side. It is read the same way.

## Constraints on reading it

- You see only what a read of the record would show you: hidden fields are left out of each entry, and a record you may not open answers `404`.
- `user` is absent and `userName` is `null` when no person made the change.
- `?sort=createdAt:desc` reverses the order. `?limit=`, `?offset=` and `?page=` page through it; `limit` runs from 1 to 100 and `offset` from 0, other values answer `400` (`VALIDATION_ERROR`). Without them, every entry is returned.
- `?named=true` lists only named versions.

## Prove it live

`PATCH` the order's `status`, then read its history: the last entry is `action: update` with the old and new `status` and your name.

<!-- sovrium:options recordHistoryEntrySchema -->
