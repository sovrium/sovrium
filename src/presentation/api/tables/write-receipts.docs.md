# Write Receipts

> The receipt every write answers with, naming the tables and records it changed, so a client refreshes exactly what moved.

Use when the person asks: "how does my client know what to refresh after a save", "match my own changes in the live feed", "the list is stale after an automation ran", "which records did this write touch".

## Operation

No operation ships for this yet: every write answer carries `X-Sovrium-Wrote`, naming the tables it changed that you may read, with ids and each table's write generation. Send `X-Sovrium-Mutation-Id` (1 to 64 letters, digits, `-` or `_`) and your own sessions' change events carry it back.

```bash
curl -i -b cookies.txt -X PATCH http://localhost:3000/api/tables/orders/records/42 \
  -H 'content-type: application/json' -H 'X-Sovrium-Mutation-Id: save-42-a' -d '{"fields":{"status":"paid"}}'
```

```json
{ "tables": [{ "table": "orders", "generation": 12, "ids": ["41", "42"] }], "pending": true }
```

## Constraints on reading the receipt

- Act on the receipt; never wait for the echo, which may come before or after the answer. The writes of an automation that a record write sets off carry no id.
- `gone` lists records you could read before and can no longer read: drop them without a read. They are also in `ids`. A deleted record is in `ids` only.
- Past 100 ids or 4,096 bytes, tables are listed without `ids` and `gone`: read them again. `incomplete: true` means tables were dropped: read everything the page shows again.
- `pending: true` means a run the write started was still running; its later writes arrive as change events with your mutation id.
- A write refused before writing has no receipt. One that changed nothing you may read answers `{"tables":[]}`.

## Constraints on other writes

- The engine's own write routes send the receipt too. An approval decision names what the resumed run wrote. A bucket, signature, link, pause or design-system write names the tables it changed, most often none.
- A write to the user directory or to your own account (a ban, a role, a group, an invitation, a session, your name or picture) answers `{"tables":[],"incomplete":true}`: read again everything the page shows.
- A malformed `X-Sovrium-Mutation-Id` answers `400`. It is not a permission and not a one-time token, and no run records it.
- Webhooks, function endpoints, manual triggers and page buttons also answer `X-Sovrium-Read-Set`: the tables their run read, and the tables those rows draw a value from (a lookup, a rollup, a count, a linked record's label).
- Send a write's generation back on a read as `X-Sovrium-Min-Generation` (`{"orders": 12}`). A server that has not seen it yet reads the table from the database and keeps no copy of the answer.
- With several server processes, an event may arrive without your mutation id.

## Prove it live

The `PATCH` above answers `X-Sovrium-Wrote` naming `orders` with `"42"` in `ids`; a subscriber of your session sees the change event carry `save-42-a`.
