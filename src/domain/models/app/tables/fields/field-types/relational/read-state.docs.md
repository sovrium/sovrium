# Read State and Unread Records

> Count each reader's unread child records, such as messages in a channel, and mark records read or unread per person.

`readState: true` on a child table's link counts, for each reader, the children she has not read. Each `channels` row then carries `unreadCount`:

```yaml
tables:
  - name: messages
    fields:
      - name: channel
        type: relationship
        relatedTable: channels
        readState: true
```

A message scroller marks the channel read as it draws messages. Elsewhere, mark it read through the API:

```
POST /api/tables/channels/records/42/read
```

:::details Read state details

- The count covers messages created after her last-read position that she may read, her own excepted.
- Rename the count with `readState: { as: unreadMessages }`.
- The scroller draws a "New" marker above the first unread message.
- A name is required when two `readState` links point at the same table.
- A row read without a signed-in reader carries no count.
- Marking a channel you may not read answers `404`.
- Read positions are personal data: in the account export, deleted with the account.

:::

## Read tracking

`readTracking: true` makes each record read or unread for each signed-in person, like an inbox. Every row she reads carries a read-only `unread`.

```yaml
tables:
  - name: applications
    readTracking: true
    fields:
      - name: applicant
        type: single-line-text
```

```
POST   /api/tables/applications/records/42/read   # mark read
DELETE /api/tables/applications/records/42/read   # mark unread
```

Both answer `{ recordId, counts, unread }`. A grid draws unread rows as unread, and opening one marks it read.

:::details Read tracking details

- A record starts unread, even one she created, and stays read after later updates.
- No answer shows another person's state or how many people read a record. A visitor without an account carries no `unread`.
- A record you may not read answers `404`. Without sign-in on the app, every mark answers `404`; on an app with sign-in, a signed-out mark is refused like any write.
- A table may be both tracked and a `readState` parent: one mark moves both.
- A field may not be named `unread` on such a table.

:::
