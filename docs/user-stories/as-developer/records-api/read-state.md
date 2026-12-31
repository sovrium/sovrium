# Read State on a Relationship

> **Feature Area**: Records API - Per-reader read state, unread counts and the "New" marker
> **Schema**: `src/domain/models/app/tables/fields/field-types/relational/relationship-field.ts`, `src/domain/models/app/tables/read-tracking.ts`
> **API Routes**: `GET /api/tables/:table/records`, `GET /api/tables/:table/records/:id`, `POST /api/tables/:table/records/:id/read`, `DELETE /api/tables/:table/records/:id/read`
> **E2E Specs**: `specs/records-api/read-state.spec.ts`

---

### Overview

Opening a channel, a space or a conversation should say what is new since the reader's last visit, and a sidebar should count it per reader. Comments have this through `comments.readTracking`; this story gives it to records, with no automation writing a row on every page view.

Read state is declared on the relationship that makes a record a child — a message's `channel` — because that link already says which parent each child belongs to. The engine then keeps, per reader and per parent, how far she has read, and the parent's rows carry her count.

A record can also be read or unread in itself, with no children to count: the answers a form files into a table, worked through like an inbox. `readTracking: true` on the table gives each of its records that state per reader, from the same per-reader store.

### Competitive Analysis

| Platform | Implementation                                                | Pros                      | Cons                                                       |
| -------- | ------------------------------------------------------------- | ------------------------- | ---------------------------------------------------------- |
| Slack    | Per-channel last-read timestamp, a "New" line, a bold channel | One position per reader   | Proprietary; no way to declare it on your own data         |
| Discord  | Per-channel read state, a red "NEW" divider, mention badges   | The divider does not move | Same: hosted, not configurable                             |
| Airtable | No read state on records; an app builds it with automations   | Flexible                  | A write per view, and every app gets the count query wrong |
| Notion   | Per-page "updates" inbox                                      | Works across pages        | Not per child record; no count to bind to a badge          |
| Jotform  | Inbox: each submission read or unread, bold until opened      | One click to mark unread  | Hosted; per-form only, not on your own tables              |
| Gmail    | Per-message read flag, bold until opened, "Mark as unread"    | The shape everyone knows  | Not configurable on your own data                          |

### Sovrium Approach

- **Configuration-as-code**: one key, `readState: true`, on the child's link field; `{ as }` names the count when two relationships point at the same parent.
- **Counts that never leak**: the count runs under the reader's read rules, so a hidden child is never counted; her own children never count either.
- **No write per view**: a scroller marks read as it draws, at most once every five seconds and once more when the page is left.
- **Self-hosted**: the read positions live in the app's own database and are personal data — listed in the account export and erased with the account.
- **One store, two uses**: a record read or unread in itself (`readTracking`) keeps the same one position per reader and record; nothing is written on the record.

---

## US-RECORDS-API-READ-STATE: Read State on a Relationship

**As a** developer,
**I want to** keep, per reader, how far she has read the children of each parent record — the messages of each channel —
**so that** a channel shows a "New" marker above what arrived since her last visit, and a sidebar or a KPI shows her own unread count, without an automation writing a row on every view.

### Configuration

```yaml
tables:
  - name: channels
    fields:
      - name: name
        type: single-line-text
  - name: messages
    fields:
      - name: body
        type: long-text
      - name: channel
        type: relationship
        relatedTable: channels
        readState: true # or { as: unreadMessages } when a parent has two
```

A `channels` row then carries `unreadCount` in its `fields`, read-only, for the reader who asked: the messages created after her last-read position that she may read, her own excepted. A row read without a reader (an anonymous visitor) carries no count.

### Marking read

- A `message-scroller` bound to the children of one parent marks that parent read up to the last child drawn, at most once every five seconds and once more when the page is left. It places a `marker` labelled "New" above the first child created after her last-read position, once, on open; the marker does not move while she reads. A redraw while she is on the page, when a colleague posts or when she sends a message herself, keeps the marker above the same message; only a reload draws it again, from her read position at that moment.
- `POST /api/tables/<parent>/records/:id/read` does the same for any other surface, and answers `{ recordId, counts }` — each count of the record by its name, after the move. A parent she may not read answers `404`, exactly as one that does not exist.

### Read state of the record itself

```yaml
tables:
  - name: applications
    readTracking: true
    fields:
      - name: applicant
        type: single-line-text
      - name: position
        type: single-line-text
```

- For a signed-in reader, every `applications` row the records API answers her, in its list, in a declared view's records or one by one, carries a read-only `unread` in its `fields`: `true` until she marks the record read, `false` after. A later update to the record does not make it unread again, and a record she created starts unread like any other. A visitor without an account carries no `unread`.
- `POST /api/tables/applications/records/:id/read` marks it read and answers `{ recordId, counts, unread: false }`; `DELETE` on the same address marks it unread and answers `{ recordId, counts, unread: true }`. Both may be repeated. A record shared with her (a person or group share that lets her read it) is marked like any other she may read. A record she may not read, a record whose share has ended or expired, a record that does not exist or is in the trash, and a table that does not track reading all get the same `404`. On an app with sign-in, a visitor without an account gets the `401` every write without an account gets, the same for every table and record; on an app without sign-in nobody has a read state, and every mark answers `404`. `DELETE` is answered only on a table declaring `readTracking`. A record imported or submitted through a form starts unread whatever value its row names for `unread`.
- A table may declare `readTracking` and be the parent of a `readState` relationship: its rows carry both values, and one mark moves both; marking it unread counts every message she may read as unread again.
- A grid over such a table, bound to the table or to one of its views, draws the rows she has not read as unread, and the row-expand panel marks a record read when it opens it (`US-PAGES-DATA-COMPONENTS-DATA-TABLE-ROW-EXPAND`).

### Acceptance Criteria

| Spec ID                    | Criterion                                                                                                                                                                                                                                  | Status |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| API-RECORDS-READ-STATE-001 | Opening a channel shows a New marker above the messages posted since the reader last read it, and her unread count drops to zero                                                                                                           | ✅     |
| API-RECORDS-READ-STATE-002 | Two members who last read a channel at different points each read their own unread count                                                                                                                                                   | ✅     |
| API-RECORDS-READ-STATE-003 | A message the reader may not read is never counted as unread                                                                                                                                                                               | ✅     |
| API-RECORDS-READ-STATE-004 | A reader's own messages never count as unread to her                                                                                                                                                                                       | ✅     |
| API-RECORDS-READ-STATE-005 | Marking a channel read answers its counts after the move, and a channel the reader may not read answers 404 like one that does not exist                                                                                                   | ✅     |
| API-RECORDS-READ-STATE-006 | A parent read without a reader carries no unread count                                                                                                                                                                                     | ✅     |
| API-RECORDS-READ-STATE-007 | A message another member posts while the reader is on the channel redraws it with the New marker still above the same message                                                                                                              | ✅     |
| API-RECORDS-READ-STATE-008 | The reader sending a message redraws the channel with the New marker still in place, and a reload draws it from her new read position                                                                                                      | ✅     |
| API-RECORDS-READ-STATE-009 | On a table that tracks reading, every record is unread to a signed-in reader until she marks it read, in her list and in each record                                                                                                       | ✅     |
| API-RECORDS-READ-STATE-010 | Marking a record read answers it read, her rows then read it as read, and a colleague updating it later leaves it read                                                                                                                     | ✅     |
| API-RECORDS-READ-STATE-011 | Marking a read record unread answers it unread, her rows read it as unread again, and it can be marked read once more                                                                                                                      | ✅     |
| API-RECORDS-READ-STATE-012 | Two readers each read their own state of a record, and no row carries anyone else’s                                                                                                                                                        | ✅     |
| API-RECORDS-READ-STATE-013 | A reader who may not read a record gets 404 on marking it read or unread, exactly as for one that does not exist, and her attempt changes nobody’s state                                                                                   | ✅     |
| API-RECORDS-READ-STATE-014 | A visitor without an account carries no read state, and her marks are refused like any write without an account, with one answer for every table and record                                                                                | ✅     |
| API-RECORDS-READ-STATE-015 | A reader who may not read some fields of a record marks it and reads her state like any other, and no answer carries those fields                                                                                                          | ✅     |
| API-RECORDS-READ-STATE-016 | A table that does not track reading carries no read state and answers 404 to both marks, and a channel marks read while refusing a mark unread                                                                                             | ✅     |
| API-RECORDS-READ-STATE-017 | A channel that also tracks its own reading carries both its unread count and its unread value, and one mark moves both                                                                                                                     | ✅     |
| API-RECORDS-READ-STATE-018 | The records of a declared view carry the reader's own unread value like the records list, a visitor reading a public view carries none, and a channel's view rows still carry no unread count                                              | ✅     |
| API-RECORDS-READ-STATE-019 | A record in the trash answers both marks as a missing record and writes nothing, and once restored it reads as its reader left it                                                                                                          | ✅     |
| API-RECORDS-READ-STATE-020 | An application imported or submitted through a form with an unread value is refused or stored without it, never a server error, while the same doors store a plain application, and every stored application starts unread to every reader | ✅     |
| API-RECORDS-READ-STATE-021 | A reader who reads a record only through a share marks it read and unread like any record she may read, and once the share ends, or on a record not shared with her, her marks answer as for a missing record                              | ✅     |

### Regression Tests

| Spec ID                           | Workflow                                                                                                  | Status |
| --------------------------------- | --------------------------------------------------------------------------------------------------------- | ------ |
| API-RECORDS-READ-STATE-REGRESSION | Members read a channel, each with their own unread count, which never reveals a message they may not read | ✅     |

### Security and privacy

- The count is computed under the reader's table and row-level read rules: a count never reveals a hidden row.
- The mark-read route requires a session and answers `404` for a parent the caller may not read, with the same body as for a missing one.
- On a table declaring `readTracking`, the mark-read and mark-unread routes require a session and answer `404`, with the body of a missing record, for a record the caller may not read (table grant, row-level read rule), a missing record, a record in the trash, and a table that does not track reading; a refused call writes nothing. On an app with sign-in, a call without an account is answered `401` by the session gate before any table or record is looked up, with one body for every table and record; on an app without sign-in, where no session gate is mounted, the handler answers it the `404` before looking anything up. A row carries only its reader's own `unread`: never another reader's, never who read it, never how many did. Field permissions play no part in it, and neither route answers a field of the record.
- Read positions (reader, parent, last-read position, instant) are personal data: listed in the account export (`readState`) and hard-deleted when the account is erased (`API-ACCOUNT-DELETE-050`). Moving a record to the trash keeps its readers' positions, so a restored record reads as it did; a permanently deleted record's positions answer nothing and are removed with each reader's account. A record's own read state is kept in the same rows, so `readTracking` adds no store.

### Out of Scope

- A record made unread again when it is updated after its reader read it, and a record its creator starts as read: a record is read exactly when its reader marked it so.
- A filter or a sort on `unread` ("unread only"), and `unread` in server-rendered row templates (`list`, `visibility.record`), the realtime stream, exports, the MCP tools or automations.
- An `inline` row expand marking its record read; the row-expand panel does.
- The relationship unread counts on a declared view's records: a view's rows carry `unread` on a table that tracks reading, never `unreadCount`.
- Removing every reader's position when a record is permanently deleted; positions go with each reader's account.
- The reader's unread rows in the grid's server-drawn first frame: the marker appears once the grid has read its first page.

- Read state on comments: comments keep `comments.readTracking`; the built-in thread uses it (see `US-RECORDS-API-RECORD-HISTORY-COMMENT-READ-AND-UNREAD-STATE`).
- The data-bound `message-scroller` itself: binding a scroller to a table is its own story (`US-DESIGN-SYSTEM-COMPONENT-TYPES-LAYOUT-MESSAGE-SCROLLER`); `API-RECORDS-READ-STATE-001` runs on it.

### Implementation References

- **Schema**: `src/domain/models/app/tables/fields/field-types/relational/relationship-field.ts` (`readState`), `src/domain/models/app/tables/read-tracking.ts` (`readTracking`)
- **Wire contract**: `src/domain/models/api/tables/records.ts` (`markRecordReadResponseSchema`, the mark-read and mark-unread answer, with its `unread`)
- **Decision**: [DEC-1572](../../decisions.md)
- **E2E Spec**: `specs/records-api/read-state.spec.ts`

### Inspiration Sources

- Slack and Discord channel read state ("New" divider, per-channel last-read position)
- Airtable community threads on building unread counts with automations
