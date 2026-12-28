# Record Sharing API

> The routes that share one record, list and remove its shares, their refusals and limits, the mail a recipient gets, and who sees share activity.

Use when the person asks: "share this record with someone by email", "who has access to this record", "remove her access to this record", "what records were shared with me".

## Operation

No operation ships for this yet: the table needs `permissions.share` in the config below, then a signed-in person calls the routes listed under Constraints.

## Config

```yaml
tables:
  - name: budgets
    fields: [{ id: 1, name: title, type: single-line-text }]
    permissions: { read: [admin, member], update: [admin, member], share: [admin, member] }
```

## Constraints on the routes

- All routes need a signed-in session and answer `Cache-Control: no-store`.
- `GET /api/tables/{table}/records/{id}/shares` lists the record's live shares, to whoever may share it now, `full` recipients and admins, with `maxLevel`, the highest level the caller may give.
- `POST /api/tables/{table}/records/{id}/shares` shares it with `{ email }` or `{ group }` at a `level`, with an optional `expiresAt`. The same recipient again changes her share (`200`, same id). Naming one recipient twice at once makes one share. Sharing again without `expiresAt` takes the end date away.
- That request knows `email`, `group`, `level`, `expiresAt`, `notify` and `page`. Any other name answers `400` `VALIDATION_ERROR`, says which, and neither makes nor changes a share.
- `DELETE /api/tables/{table}/records/{id}/shares/{shareId}` removes one share (`204`).
- `GET /api/shares` lists the live shares naming the caller, as a person or through a group.
- A person recipient gets one mail naming the sharer, the record and the level, with a link to the record, unless the request sends `notify: false`. A group is not mailed.

## Constraints on refusals and limits

- An unknown record, one the caller cannot read, a table without `share`, another record's share and a caller who may not list shares all get the same `404`.
- `400`: `share_level_too_high`, `share_chain_too_long`, `share_expiry_invalid`, `share_recipient_unknown` (no account or group by that name), `share_recipient_self`. They are checked in that order.
- `409`: `share_limit_reached` past 25 shares on one record; `share_exists` when someone else's share already names the recipient. Only that sharer or an admin changes it.
- `429` with `Retry-After`: past 30 shares made or changed by one person in an hour, or after ten addresses she typed matched no account within an hour. A restart resets both counts.

## Constraints on share activity

- Each share writes a `share` entry on the record's activity, each removal an `unshare` entry, naming who acted, the recipient and the level.
- Only an admin reads them, with a passkey when `auth.passkeys.requireForAdmin` is on, on `GET /api/activity` (`action=share`, `action=unshare`) and in the record's history.

## Prove it live

`POST /api/tables/budgets/records/<id>/shares` with `{ "email": "<address>", "level": "comment" }` answers with the share's id; `GET` on the same path lists it; `DELETE .../shares/<shareId>` answers `204` and the list is empty again.
