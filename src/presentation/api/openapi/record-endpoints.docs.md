# Record Endpoints

> Every path that reads or writes records: create, read, update and delete, buttons and approvals, batches, trash and history, comments and live feeds.

Use when the person asks: "which URL creates a record", "update a hundred records at once", "restore a deleted record over the API", "what route lists a record's comments".

## Operation

No operation ships for this yet: call the route (**REST API Overview** for credentials and errors). For example:

```bash
curl -b cookies.txt -X PATCH http://localhost:3000/api/tables/tasks/records/42 \
  -H 'Content-Type: application/json' -d '{"status":"Done"}'
```

## One record, buttons and approvals

- `GET`, `POST /api/tables/{tableId}/records`: list, create. `GET`, `PATCH`, `DELETE /api/tables/{tableId}/records/{recordId}`: read, update, delete.
- `DELETE` moves a record to the trash. `?permanent=true` or `?purge=true` deletes it for good, for an admin-equivalent role only. HTML forms post to `POST .../records/{recordId}/update` and `.../delete`.
- `POST .../records/{recordId}/buttons/{fieldName}`: invoke a record button field. `GET .../buttons/{fieldName}/call`: open a call button's room on the video service.
- `GET .../records/{recordId}/approvals`, `GET /api/tables/{tableId}/approvals`: the approval requests raised on a record, on a table.

## Batches

- `POST /api/tables/{tableId}/records/batch`: create 1 to 1000. `PATCH .../records/batch`: update 1 to 100. `DELETE .../records/batch` or `POST .../records/batch/delete`: soft-delete 1 to 100. `POST .../records/batch/restore`: restore 1 to 100. `POST .../records/upsert`: create or update 1 to 100.
- Batch delete reads `permanent` from the JSON body only. `?permanent=true` does nothing here.
- HTML forms post to `POST .../records/bulk-delete` and `bulk-update`. `bulk-update` applies one change to every listed record, as a PATCH of each would, and clears a field with JSON `null`; a key that names no field is refused with `400`.
- `bulk-update` and `bulk-delete` take at most 100 records. A request naming more is refused whole with `400` and changes nothing; send the rest in another request.
- A refused `bulk-update` or `bulk-delete` changes nothing and answers what the batch route answers: a `unique` value held by a record you cannot read is a `404`, one you can read a `409`. It never follows its `_redirect`.

## Trash, history, comments and live feeds

- `GET /api/tables/{tableId}/trash`: trashed records. `POST .../records/{recordId}/restore`: restore one. `GET .../records/{recordId}/history`: its change history.
- `GET`, `POST .../records/{recordId}/comments`: list, add. `POST .../comments/read`: mark comments read. `GET`, `PATCH`, `DELETE .../comments/{commentId}`: read, update, delete one.
- `GET /api/tables/{tableId}/subscribe`: subscribe to record changes. `GET .../subscribe/sse`: the Server-Sent Events stream. `GET /api/realtime/presence`: current presence.

## Prove it live

`DELETE` a record, then `GET /api/tables/tasks/trash`: it is listed there, and `POST .../records/42/restore` brings it back.
