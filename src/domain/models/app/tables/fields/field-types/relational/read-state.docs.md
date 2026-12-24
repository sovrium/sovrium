# Read State and Unread Records

> Count each reader's unread child records, such as messages in a channel, and mark records read or unread per person.

Use when the person asks: "show how many unread messages each channel has", "mark applications as read like an inbox", "highlight what I have not opened yet".

## Operation

No operation ships for this yet: edit the config below.

## Config

`readState: true` on a child table's link gives each parent row, per reader, an `unreadCount`. `readTracking: true` on a table makes each record read or unread per person, with a read-only `unread`:

```yaml
tables:
  - name: channels
    fields: [{ id: 1, name: title, type: single-line-text }]
  - name: messages
    fields:
      - { id: 1, name: channel, type: relationship, relatedTable: channels, readState: true } # or readState: { as: unreadMessages }
  - name: applications
    readTracking: true
    fields: [{ id: 1, name: applicant, type: single-line-text }]
```

```
POST   /api/tables/applications/records/42/read   # mark read
DELETE /api/tables/applications/records/42/read   # mark unread
```

## Constraints

- `unreadCount` covers messages created after her last-read position that she may read, her own excepted. A row read without a signed-in reader carries no count.
- A message scroller marks the channel read as it draws messages, with a "New" marker above the first unread. Elsewhere, `POST /api/tables/channels/records/42/read`.
- A name (`as`) is required when two `readState` links point at the same table.
- Both mark routes answer `{ recordId, counts, unread }`. A grid draws unread rows as unread; opening one marks it read.
- A tracked record starts unread, even one she created, and stays read after later updates.
- No answer shows another person's state or how many people read a record. A visitor without an account carries no `unread`.
- A record she may not read answers `404`. Without sign-in on the app, every mark answers `404`; with sign-in, a signed-out mark is refused like any write.
- A table may be both tracked and a `readState` parent: one mark moves both.
- Refused: a field named `unread` on a tracked table.
- Read positions are personal data: in the account export, deleted with the account.

## Prove it live

`POST /api/tables/applications/records/42/read` answers `"unread": false`, and the grid draws that row as read.
