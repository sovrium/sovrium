# Record Fields and Authorship

> What one record carries on the wire: its id, its values, the labels and AI state beside them, and the authorship the server stamps on every write.

Use when the person asks: "who created this record", "when was it last changed", "why can't I set created_by from my import", "what is `_display` in the answer".

## Operation

Nothing to call: every read and write of the records API answers this shape. To show authorship as columns, declare the fields below; the AI proposal routes are under Constraints.

## Config

```yaml
auth: { strategies: [{ type: emailAndPassword }] } # authorship fields need sign-in
tables:
  - name: invoices
    fields:
      - { id: 1, name: reference, type: single-line-text }
      - { id: 2, name: created_by, type: created-by } # shows createdBy as a column
      - { id: 3, name: updated_by, type: updated-by }
      - { id: 4, name: deleted_by, type: deleted-by }
```

## Constraints on ids

- A record `id` is a string (`"42"`), and so is every link value: `"7"`, or `["7", "9"]` for a many-to-many, on every wire: responses, webhooks, real-time events, automation triggers, history and comments. A write or a filter may still send a number.
- Versions 0.29.1 and earlier answered some ids as numbers. Code comparing an id with a number now never matches, and raises no error: compare as strings (`record.company === '1'`, `String(value)`), store ids as text. `sovrium changelog --since <your version>` lists every breaking change.

## Constraints on authorship

- The server stamps authorship on every write and ignores any value a request sends for it.
- `createdBy` and `createdAt` are set when the record is created and never change.
- `updatedBy` and `updatedAt` are set on create and re-stamped on each write. `updatedAt` is also the optimistic-locking token (**Updating a Record**).
- `deletedBy` and `fields.deleted_at` are set on a soft delete and cleared on restore; a live record carries neither.
- `createdAt` or `updatedAt` reads `null` when the stored time is missing or does not read as a date-time, which only happens to a row written outside the records API. It is never filled in with the time of the request.

## Constraints on labels and AI fields

- `_display` appears only where a link or a user field needs a label beside its stored key. A create or an update answers it for the links and user fields it wrote, as the writer may read them.
- `_aiCompute` appears only on a table with AI fields; **AI Fields** covers it and `review: true` proposals.
- `POST /api/tables/{table}/proposals` asks for proposals on up to 100 existing records (`202`, `{ requested }`). `POST /api/tables/{table}/proposals/dismiss` removes the waiting ones (`200`, `{ dismissed }`).
- A record named twice counts once. A missing or trashed record answers `404` for the whole request.
- A proposal shows only to a caller who may read the field and every one of its sources, and never sits in `fields` until a person writes it.

## Prove it live

Create a record, then `GET /api/tables/invoices/records/<id>`: `createdBy` is your account and `fields.created_by` shows it; a `createdBy` sent in the body was ignored.

<!-- sovrium:options recordSchema -->
