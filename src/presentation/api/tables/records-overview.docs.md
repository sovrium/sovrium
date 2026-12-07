# Records Overview

> Every declared table exposes a full REST API for its rows: the URL layout, the response envelope, the authorship the server stamps, and the rules every records endpoint obeys.

Every table in the config gets a REST API for its rows, with nothing to register. Pages, forms, automations and outside scripts all read and write through it.

```
GET /api/tables/contacts/records?limit=20
```

`:tableId` is the table's numeric id or its name.

| Method and path                                                                  | Description                                                |
| -------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| `POST /api/tables/:tableId/records`                                              | Create one record                                          |
| `GET /api/tables/:tableId/records`                                               | List records, with filtering, sorting, paging and grouping |
| `GET /api/tables/:tableId/records/:recordId`                                     | Read one record                                            |
| `PATCH /api/tables/:tableId/records/:recordId`                                   | Partially update one record                                |
| `DELETE /api/tables/:tableId/records/:recordId`                                  | Soft-delete one record                                     |
| `POST /api/tables/:tableId/records/upsert`                                       | Create or update, matched on a key                         |
| `POST \| PATCH \| DELETE /api/tables/:tableId/records/batch`                     | Batch create, update and soft-delete                       |
| `POST /api/tables/:tableId/records/:recordId/restore`                            | Restore a soft-deleted record                              |
| `POST /api/tables/:tableId/records/batch/restore`                                | Restore many records                                       |
| `GET /api/tables/:tableId/records/:recordId/history`                             | The record's change history                                |
| `GET \| POST \| PATCH \| DELETE /api/tables/:tableId/records/:recordId/comments` | The record's comment thread                                |
| `GET /api/tables/:tableId/trash`                                                 | Browse soft-deleted records                                |
| `GET /api/tables/:tableId/subscribe`                                             | Real-time subscription                                     |

## The `fields` envelope

A write body carries a `fields` object mapping field names to values.

```json
{
  "fields": {
    "email": "john@example.com",
    "first_name": "John",
    "last_name": "Doe"
  }
}
```

A single create also accepts the bare object (`{ "email": "john@example.com" }`). Batch and upsert accept only the envelope.

## What a record carries

A record answers with its id, its field values and the authorship the server stamped.

<!-- sovrium:options recordSchema -->

`_display` appears only where a link or a user field needs a label beside its stored key. A create or an update answers it for the links and user fields it wrote, as the writer may read them. `_aiCompute` appears only on a table with AI fields; see **AI Fields** for it and for `review: true` proposals.

:::details AI field proposals over the API

- `POST /api/tables/{table}/proposals` asks for proposals on up to 100 existing records (`202`, `{ requested }`).
- `POST /api/tables/{table}/proposals/dismiss` removes the waiting ones (`200`, `{ dismissed }`).
- A record named twice counts once. A missing or trashed record answers `404` for the whole request.
- A proposal shows only to a caller who may read the field and every one of its sources, and never sits in `fields` until a person writes it.

:::

## Ids are strings

A record `id` is a string (`"42"`), and so is every link value: `"7"`, or `["7", "9"]` for a many-to-many. This holds on every wire: responses, webhooks, real-time events, automation triggers, history and comments. A write or a filter may still send a number.

:::details Upgrading from 0.29.1 or earlier

Those versions answered some ids and link values as numbers. Code comparing an id with a number now never matches, and raises no error. Compare as strings (`record.company === '1'`, or `String(value)`), and store persisted ids as text. `sovrium changelog --since <your version>` lists every breaking change.

:::

## The list envelope

A list answers with `records`, the page, and `pagination`, the total beside the window.

```json
{
  "records": [{ "id": "1", "fields": {} }],
  "pagination": { "total": 128, "limit": 20, "offset": 0 }
}
```

## Authorship is stamped, never accepted

The server stamps authorship on every write and ignores any value a request sends for it.

| Field                             | Set when                     | Afterwards                                        |
| --------------------------------- | ---------------------------- | ------------------------------------------------- |
| `createdBy` / `createdAt`         | The record is created        | Never changes                                     |
| `updatedBy` / `updatedAt`         | Created, and on every update | Re-stamped on each write                          |
| `deletedBy` / `fields.deleted_at` | Soft-deleted                 | Cleared on restore; a live record carries neither |

`createdAt` or `updatedAt` reads `null` when the stored time is missing or does not read as a date-time, which only happens to a row written outside the records API. It is never filled in with the time of the request.

To show them as columns, declare `created-by`, `updated-by` and `deleted-by` fields. `updatedAt` is also the optimistic-locking token (see **Create, Read and Update**).

## Rules every records endpoint obeys

- No session answers `401`. An unknown table answers `404`.
- Create, read, update and delete are granted per table and role; see **Table Permissions**.
- Responses omit fields you may not read.
- Every denial answers `404`, never `403`, so a missing record and a forbidden one look the same. A `404` on a write does not prove the row is gone.

:::details Write refusals every route shares

- A value of the wrong type, or a missing required field, answers `400`.
- A field the table does not declare answers `400` naming it, when you may read or write every field. Where the table holds a field you may neither read nor write, it answers `404` instead, so the answer does not reveal which fields exist.
- A write naming an engine column (`id`, `created_at`, `updated_at`, `deleted_at`, `created_by`, `updated_by`, `deleted_by`) the table does not declare answers `400` with `Cannot write to readonly field '<name>'`. Nothing is written.
- A `created-at`, `updated-at` or `deleted-at` field the table declares, whatever its name, is refused the same way, for every caller.
- A request naming an authorship column the table does not declare, or one you may neither read nor write, answers `400`.
- An id that is not a record key answers `404`. In a batch, an update skips it and a delete or restore answers `404`.
- A record enters and leaves the trash only through the delete and restore routes.

:::

## Measuring what a request costs the database

With `SOVRIUM_DB_QUERY_HEADER=on`, every response carries `X-Sovrium-Db-Queries` (SQL statements issued) and `X-Sovrium-Db-Rows` (rows read). Use it in a test environment to pin a request's cost.

:::details Keep it off in production

The counts let a caller tell a missing record from a hidden one, which the `404` answers exist to hide.

:::

## Raw values and display values

Values come back as stored. `?format=display` renders currency, dates, durations and attachment names for a human; see **Upsert and Delete**.
