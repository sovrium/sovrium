# Real-Time Subscriptions

> How a data-bound view stays current without a reload, the endpoints behind it, and the messages a programmatic client reads.

A signed-in reader's page follows its tables with nothing to configure. A programmatic client subscribes to a table's change feed through the endpoints below.

```yaml
pages:
  - name: Inbox
    path: /inbox
    components:
      - type: list
        dataSource: { table: conversations } # follows other people's changes on its own
        listDisplay:
          itemTemplate: { title: $record.contact, subtitle: $record.last_message }
      - type: kpi
        label: Unread
        dataSource:
          table: conversations
          filter:
            - { field: unread, operator: eq, value: true }
        kpiAggregate: { function: count }
```

## What a signed-in reader sees

A `table`, a `list` drawn with `listDisplay.itemTemplate`, a `kanban`, a `kpi` and a `chart` follow other people's changes. Every write made on the page refreshes what it changed.

A visitor who is not signed in holds no connection. Her page reads when it loads and after her own writes.

A platform endpoint has no change feed. Re-read it on an interval:

```yaml
pages:
  - name: Users
    path: /users
    components:
      - type: list
        dataSource:
          system:
            endpoint: /api/admin/users
            rowsKey: users
            pollIntervalMs: 10000 # without it, the endpoint is read once
        listDisplay:
          itemTemplate: { title: $record.name }
```

:::details What a page follows, and what it does not

- A list, a grid, a board, a gallery or a calendar takes an edit or a removal in place, and a new record where it can place it. Counts, charts and figures read again, once per burst of changes.
- A record she is editing keeps what she typed, and a notice says someone else changed it.
- The page holds one connection. Each change is judged for her as a subscription is: a record she may not read sends nothing, a record leaving her view is removed, hidden fields are never sent.
- A list whose filter, search or sort the browser cannot judge reads itself again. A write of more than a hundred records is one read of each element.
- Her own changes are recognised on the page that made them, and arrive as anyone else's on her other tabs.
- A `table` bound to one of its table's views keeps the view's rows as they were when the page loaded.
- Rows the server draws (a `container` with a `dataSource`, a `list` whose rows come from `children`) are drawn again after a write on the page, not when another person changes the table. Draw them as a `list` with `listDisplay.itemTemplate` to have them follow it.
- A system read's polling and its refusals are in **System Sources**.

:::

## Subscribing from your own client

Each table has one change feed. A request with `Upgrade: websocket` gets a WebSocket; anything else gets Server-Sent Events.

```
GET /api/tables/orders/subscribe       # WebSocket or Server-Sent Events
GET /api/tables/orders/subscribe/sse   # the same handler, named for its transport
```

The feed pushes every committed change, whatever made it: API writes, batches, forms, automations, MCP tools and cascades.

```json
{ "type": "change", "event": "insert", "record": { "id": "42", "fields": {} } }
{ "type": "change", "event": "update", "record": {}, "oldRecord": {} }
{ "type": "change", "event": "delete", "recordId": "42" }
{ "type": "resync", "table": "orders", "reason": "bulk-change", "timestamp": "2026-04-05T12:00:00Z" }
{ "type": "heartbeat", "timestamp": "2026-04-05T12:00:00Z" }
```

A write that changes more than 100 rows of a table sends one `resync` instead: read the table again. Merge each event into the row you hold, or re-read the record. An event is not a full read.

| `type`              | Purpose                                                                        |
| ------------------- | ------------------------------------------------------------------------------ |
| `change`            | An insert, update or delete; the payload mirrors the `{ id, fields }` envelope |
| `resync`            | A write changed too many rows to announce one by one; read the table again     |
| `conflict`          | A concurrent edit overwrote a pending optimistic change                        |
| `heartbeat`         | Keep-alive                                                                     |
| `subscribed`        | Handshake confirmation, echoing the resolved filter and fields                 |
| `unsubscribed`      | Unsubscription confirmation                                                    |
| `join` / `leave`    | Someone opened or left a page declaring `presence: true`                       |
| `presence-sync`     | The full presence snapshot, sent once on join                                  |
| `connection-status` | Transport connectivity                                                         |

:::details What an event holds

- Insert and update carry the record's declared fields you may read; a delete carries only the id. Links are string ids, checkboxes `true` or `false`.
- An attachment arrives as its storage key, not a download URL. A lookup from a table with a row-level rule that applies to you is left out. Read the record for either.
- A restored record arrives as an `insert`. An upsert sends `insert` for created rows and `update` for matched ones. A cascaded soft delete arrives as a `delete` on the child table, a cascaded set-null as an `update`.
- An update that changes only a record's many-to-many links arrives as an `update` of that record.
- A subscription inherits the data source's `filter` and `sort`. A row edited out of the filter arrives as that transition, so you can drop it.
- WebSocket frames and SSE `data:` events carry the same shapes.

:::

## Who receives what

A subscriber gets the rows the records API would list her. Anyone else gets the `404` of a table that does not exist; without a session, `401`.

:::details How each change is judged per subscriber

- An insert or update is delivered when she may read the row as changed. A row entering her view carries only its new values.
- A row leaving her view arrives as a `delete` of its id. A delete arrives when she could read the row before.
- On a table read row by row (`auth.scopeTables`, field rules, a write-only field), a subscriber whose role reads no field gets only the rows a grant opens.
- A `resync` reaches her only when one of the changed rows is one she may read.
- `X-Subscription-Fields` lists the fields her role reads. An event for a row a record grant opens may carry more; read the fields from the event.
- A subscription `filter` is judged only on fields she may read.
- The `404` body is `{"success":false,"error":"Not Found","message":"Resource not found","code":"NOT_FOUND"}`.

:::

## When a subscription closes

| Close code | Reason          | What to do                                                   |
| ---------- | --------------- | ------------------------------------------------------------ |
| `4001`     | `grant-changed` | Reconnect at once; the new access is judged on the handshake |
| `4401`     | `session-ended` | Do not reconnect. Send the person to sign in, then subscribe |

A Server-Sent-Events stream lives at most 25 seconds and simply ends; `EventSource` reconnects on its own.

:::details What closes a subscription

- A change of role, groups, organisation membership or record grants, or a ban, closes that person's connections at once. A change made outside the engine, such as in the database, is caught within 30 seconds.
- Signing out, revoking the session or its expiry closes only that session's connections. Revoking all sessions, a ban, or deleting the account closes them all.
- Up to 0.29.1, neither closed a subscription. A client that reconnects on every close loops on `401` after a sign-out: handle `4401` apart.

:::

## What a write answers

Every write answer carries `X-Sovrium-Wrote`, naming the tables it changed that you may read, with ids and each table's write generation. Send `X-Sovrium-Mutation-Id` (1 to 64 letters, digits, `-` or `_`) and your own sessions' change events carry it back. Act on the receipt; never wait for the echo, which may come before or after the answer.

```json
{ "tables": [{ "table": "orders", "generation": 12, "ids": ["41", "42"] }], "pending": true }
```

:::details Reading the receipt

- `gone` lists records you could read before the write and can no longer read: drop them without a read. They are also in `ids`. A deleted record is in `ids` only.
- Past 100 ids or 4,096 bytes, tables are listed without `ids` and `gone`: read them again. `incomplete: true` means tables were dropped: read everything the page shows again.
- `pending: true` means a run the write started was still running; its later writes arrive as change events with your mutation id.
- A write refused before writing has no receipt. One that changed nothing you may read answers `{"tables":[]}`.
- The engine's own write routes send the receipt too. An approval decision names what the resumed run wrote. A bucket, signature, link, pause or design-system write names the tables it changed, most often none.
- A write to the user directory or to your own account (a ban, a role, a group, an invitation, a session, your name or picture) answers `{"tables":[],"incomplete":true}`: read again everything the page shows.
- A malformed `X-Sovrium-Mutation-Id` answers `400`. It is not a permission and not a one-time token, and no run records it.
- Webhooks, function endpoints, manual triggers and page buttons also answer `X-Sovrium-Read-Set`: the tables their run read, and the tables those rows draw a value from (a lookup, a rollup, a count, a linked record's label).
- Send a write's generation back on a read as `X-Sovrium-Min-Generation` (`{"orders": 12}`). A server that has not seen it yet reads the table from the database and keeps no copy of the answer.
- With several server processes, an event may arrive without your mutation id.

:::

## Presence and conflicts

A page with `presence: true` shows who else is on it, as an avatar group with one avatar per person (Reference: shadcn/ui Avatar). On a page showing one record, such as `/orders/42`, presence belongs to that record.

When a concurrent edit overwrites a pending optimistic change, the server sends `conflict` and its value wins. To refuse the overwrite instead, send `updatedAt` on the `PATCH` (see **Create, Read and Update**).

:::details Presence access and limits

- `GET /api/realtime/presence?pagePath=…` answers only for a declared page with `presence: true` that you may open. Otherwise `404`, naming nobody.
- On a record page, you must be able to read that record. An address naming no record answers `404`.
- Losing access, or the record moving out of your view or off the address, ends your presence stream; the others get your `leave`.
- Ten presence streams per person, apart from the ten record subscriptions. The eleventh of either answers `429` with `Retry-After`.

:::

## Connection budget

Each person may hold ten record subscriptions. A programmatic client opens one per table it follows, so plan several tabs or tables against that cap.

:::details Transport constants

Reconnect backoff 1, 2, 4 and 8 seconds, capped at 30. Heartbeat every 30 seconds. Idle timeout five minutes. Presence goes stale after one minute, with at most fifty entries per page. Open WebSockets re-check access every 30 seconds.

:::
