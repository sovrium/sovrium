# Subscribing to Changes

> Follow a table's change feed from your own client over WebSocket or Server-Sent Events, and read the messages it pushes.

Use when the person asks: "push new orders to my own app", "listen for changes in a table", "a webhook-like live feed over WebSocket", "my script should know when a record changes".

## Operation

No operation ships for this yet: each table has one change feed. A request with `Upgrade: websocket` gets a WebSocket; anything else gets Server-Sent Events. `GET /api/tables/:tableId/subscribe/sse` is the same handler, named for its transport.

```bash
curl -N -b cookies.txt http://localhost:3000/api/tables/orders/subscribe/sse
```

```json
{ "type": "change", "event": "insert", "record": { "id": "42", "fields": {} } }
{ "type": "change", "event": "update", "record": {}, "oldRecord": {} }
{ "type": "change", "event": "delete", "recordId": "42" }
{ "type": "resync", "table": "orders", "reason": "bulk-change", "timestamp": "2026-04-05T12:00:00Z" }
```

## Constraints on message types

- The feed pushes every committed change, whatever made it: API writes, batches, forms, automations, MCP tools and cascades. WebSocket frames and SSE `data:` events carry the same shapes.
- `change`: an insert, update or delete; the payload mirrors the `{ id, fields }` envelope. Merge each event into the row you hold, or re-read the record: an event is not a full read.
- `resync`: a write changed more than 100 rows of the table; read the table again.
- `conflict`: a concurrent edit overwrote a pending optimistic change. `heartbeat`: keep-alive. `subscribed`: handshake, echoing the resolved filter and fields. `unsubscribed`: its confirmation. `connection-status`: transport connectivity.
- `join` / `leave`: someone opened or left a page declaring `presence: true`; `presence-sync`: the full snapshot, sent once on join.

## Constraints on what an event holds

- Insert and update carry the record's declared fields you may read; a delete carries only the id. Links are string ids, checkboxes `true` or `false`.
- An attachment arrives as its storage key, not a download URL. A lookup from a table with a row-level rule that applies to you is left out. Read the record for either.
- A restored record arrives as an `insert`. An upsert sends `insert` for created rows and `update` for matched ones. A cascaded soft delete arrives as a `delete` on the child table, a cascaded set-null as an `update`.
- An update that changes only a record's many-to-many links arrives as an `update` of that record.
- A subscription inherits the data source's `filter` and `sort`. A row edited out of the filter arrives as that transition, so you can drop it.
- Who receives which change, and when a feed closes, is in **Realtime Access and Limits**.

## Prove it live

With the `curl` above open, create an order through the API: the stream prints one `change` message with `"event":"insert"` and the new id.
