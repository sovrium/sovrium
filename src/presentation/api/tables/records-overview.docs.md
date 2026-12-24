# Records Overview

> Every declared table exposes a full REST API for its rows: the URL layout, the request and list envelopes, and the rules every records endpoint obeys.

Use when the person asks: "how do I add records from my own script", "is there an API for my tables", "sync my data from another tool", "what URL lists my contacts".

## Operation

Every table in the config gets these routes, with nothing to register; pages, forms, automations and outside scripts all use them. `:tableId` is the table's numeric id or its name. An AI client on MCP calls the same operations as `{app}_{table}_list`, `_read`, `_create`, `_update` and `_delete`.

| Method and path                                              | Does                                      |
| ------------------------------------------------------------ | ----------------------------------------- |
| `POST /api/tables/:tableId/records`                          | Create one record                         |
| `GET /api/tables/:tableId/records`                           | List, with filter, sort, paging, grouping |
| `GET /api/tables/:tableId/records/:recordId`                 | Read one record                           |
| `PATCH /api/tables/:tableId/records/:recordId`               | Partially update one record               |
| `DELETE /api/tables/:tableId/records/:recordId`              | Soft-delete one record                    |
| `POST /api/tables/:tableId/records/upsert`                   | Create or update, matched on a key        |
| `POST \| PATCH \| DELETE /api/tables/:tableId/records/batch` | Batch create, update and soft-delete      |

## Restore, activity and live routes

| Method and path                                                                  | Does                          |
| -------------------------------------------------------------------------------- | ----------------------------- |
| `POST /api/tables/:tableId/records/:recordId/restore`                            | Restore a soft-deleted record |
| `POST /api/tables/:tableId/records/batch/restore`                                | Restore many records          |
| `GET /api/tables/:tableId/records/:recordId/history`                             | The record's change history   |
| `GET \| POST \| PATCH \| DELETE /api/tables/:tableId/records/:recordId/comments` | The record's comment thread   |
| `GET /api/tables/:tableId/trash`                                                 | Browse soft-deleted records   |
| `GET /api/tables/:tableId/subscribe`                                             | Real-time subscription        |

## Envelopes

A write body carries a `fields` object mapping field names to values:

```json
{ "fields": { "email": "john@example.com", "first_name": "John", "last_name": "Doe" } }
```

A list answers `records`, the page, beside `pagination`, the total:

```json
{
  "records": [{ "id": "1", "fields": {} }],
  "pagination": { "total": 128, "limit": 20, "offset": 0 }
}
```

## Constraints

- A single create also accepts the bare object (`{ "email": "john@example.com" }`). Batch and upsert accept only the envelope.
- Ids are strings (`"42"`), link values too (**Record Fields and Authorship**).
- No session answers `401`. An unknown table answers `404`.
- Create, read, update and delete are granted per table and role (**Table Permissions**). Responses omit fields you may not read.
- Every denial answers `404`, never `403`, so a missing record and a forbidden one look the same. A `404` on a write does not prove the row is gone.
- Values come back as stored. `?format=display` renders them for a human (**Raw and Display Values**).

## Prove it live

`curl -b cookies.txt "http://localhost:3000/api/tables/contacts/records?limit=20"` answers `200` with `records` and `pagination.total`; signed out it answers `401`.
