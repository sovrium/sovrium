# Real-Time Subscriptions

> How a page stays current without a reload when other people change its tables, and what it follows and what it does not.

Use when the person asks: "show new messages without refreshing", "the board should update when a colleague moves a card", "live counters on the dashboard", "refresh the user list every ten seconds".

## Operation

Nothing to configure: a signed-in reader's page follows its tables. A `table`, a `list` drawn with `listDisplay.itemTemplate`, a `kanban`, a `kpi` and a `chart` follow other people's changes, and every write made on the page refreshes what it changed. A script follows a table through **Subscribing to Changes**.

## Config

```yaml
pages:
  - name: inbox
    path: /inbox
    components:
      - type: list
        dataSource: { table: conversations } # follows other people's changes on its own
        listDisplay: { itemTemplate: { title: $record.contact, subtitle: $record.last_message } }
      - type: list
        dataSource:
          system: { endpoint: /api/admin/users, rowsKey: users, pollIntervalMs: 10000 } # no feed: re-read every 10 s
        listDisplay: { itemTemplate: { title: $record.name } }
tables:
  - name: conversations
    fields:
      [
        { id: 1, name: contact, type: single-line-text },
        { id: 2, name: last_message, type: long-text },
      ]
```

## Constraints on what follows

- A visitor who is not signed in holds no connection: her page reads when it loads and after her own writes.
- A platform endpoint has no change feed: without `pollIntervalMs` it is read once. Its polling and refusals are in **System Sources**.
- A list, a grid, a board, a gallery or a calendar takes an edit or a removal in place, and a new record where it can place it. Counts, charts and figures read again, once per burst of changes; a burst an automation writes arrives as a few updates, not one per record.
- A list whose filter, search or sort the browser cannot judge reads itself again. A write of more than a hundred records is one read of each element.
- A `table` bound to one of its table's views keeps the view's rows as they were when the page loaded.
- A record page shows its record's new values, and the new lookups, rollups and counts when only a related record was written. For other people's changes, it needs an element on the page reading that table: a `list` of the payments keeps the invoice's total current.
- Rows the server draws (a `container` with a `dataSource`, a `list` whose rows come from `children`) are drawn again after a write on the page, not when another person changes the table. Draw them as a `list` with `listDisplay.itemTemplate` to have them follow it.

## Constraints on the connection

- The page holds one connection. Each change is judged for her as a subscription is: a record she may not read sends nothing, a record leaving her view is removed, hidden fields are never sent.
- A record she is editing keeps what she typed, and a notice says someone else changed it.
- Her own changes are recognised on the page that made them, and arrive as anyone else's on her other tabs. A change an automation makes because of her write reaches the page like anyone else's.
- After the connection drops, the page reconnects after a wait that grows with each attempt and differs from page to page, then reads what it shows once, in one request.
- After five failed attempts the page stops trying. It tries again when the network comes back or its tab is shown again.

## Prove it live

Open `/inbox` in two browsers signed in as two people; a conversation one creates appears in the other's list without a reload.
