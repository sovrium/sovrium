# Record History & Comments

> **Feature Area**: Records API - Activity Tracking
> **Schema**: `src/domain/models/app/tables/`
> **API Routes**: `GET /api/tables/:tableId/records/:recordId/history`, `POST /api/tables/:tableId/records/:recordId/history/:entryId/restore`, `PUT /api/tables/:tableId/records/:recordId/history/:entryId/label`, `GET /api/tables/:tableId/records/:recordId/comments`, `POST /api/tables/:tableId/records/:recordId/comments`, `PATCH /api/tables/:tableId/records/:recordId/comments/:commentId`, `DELETE /api/tables/:tableId/records/:recordId/comments/:commentId`
> **E2E Specs**: `specs/records-api/record-history/`

---

## Overview

Sovrium tracks all record changes through an activity log and supports a comments system for collaboration. History entries capture field-level changes, user attribution, and timestamps.

Comments carry `@[<userId>]` mention markup. Mentions are **resolved by the client** and passed as a `mentions[]` array of user IDs; the server stores the markup verbatim and never parses names out of the body. Mentions feed the comment-posted automation trigger (`{{trigger.mentions}}`) — Sovrium does not itself send a mention notification.

---

## US-RECORDS-API-RECORD-HISTORY-COMMENT-WRITE: Comment write

**As a** developer,
**I want to** create, edit, and delete comments on records,
**so that** users can collaborate, correct mistakes, and remove inappropriate content.

### API Request

```
POST /api/tables/1/records/123/comments
PATCH /api/tables/1/records/123/comments/1
DELETE /api/tables/1/records/123/comments/1
Content-Type: application/json

{
  "content": "This looks good! @[u_01H8X…] can you confirm the numbers?",
  "mentions": ["u_01H8X…"]
}
```

`mentions[]` is **supplied by the client as already-resolved user IDs**. The
server does not parse `@<name>` out of `content` — the markup is stored
verbatim, and `mentions[]` is what populates `{{trigger.mentions}}` for the
comment-posted automation trigger. Both fields are optional.

A comment mentions **at most 50 distinct people**, counting the `@[<userId>]`
markup of its text and the `mentions[]` array together (an id in both is one
mention). A request naming more is refused whole with `400 VALIDATION_ERROR`,
whose error message names the limit; nothing is stored and no mention is
silently dropped (`-CREATE-011`).

### Response

Shape per `createCommentResponseSchema` (`src/domain/models/api/tables/comments.ts`)
— the comment is wrapped, timestamps are camelCase ISO 8601, and the author is
surfaced as `userId` plus a `user` object, and `mentions` lists the `{ id, name }`
of each person the body's markup names who can read the record. The edit
response (`PATCH`) carries the same `mentions` for the edited body
(`-UPDATE-011`).

```json
{
  "comment": {
    "id": "c_01H8X…",
    "content": "This looks good! @[u_01H8X…] can you confirm the numbers?",
    "userId": "u_01H8Y…",
    "recordId": "123",
    "tableId": "1",
    "createdAt": "2025-01-15T11:00:00Z",
    "updatedAt": "2025-01-15T11:00:00Z",
    "user": { "id": "u_01H8Y…", "name": "Bob", "image": null },
    "mentions": [{ "id": "u_01H8X…", "name": "Carol" }]
  }
}
```

### Acceptance Criteria

| Spec ID                                               | Criterion                                                                                                                                                                                                                                                                                                             | Status |
| ----------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-TABLES-RECORDS-COMMENTS-CREATE-001                | Returns 201 Created with the created comment                                                                                                                                                                                                                                                                          | ✅     |
| API-TABLES-RECORDS-COMMENTS-CREATE-002                | Stores `@[<userId>]` mention markup verbatim in content                                                                                                                                                                                                                                                               | ✅     |
| API-TABLES-RECORDS-COMMENTS-CREATE-003                | Returns 400 when content is empty                                                                                                                                                                                                                                                                                     | ✅     |
| API-TABLES-RECORDS-COMMENTS-CREATE-004                | Returns 400 when content exceeds max length                                                                                                                                                                                                                                                                           | ✅     |
| API-TABLES-RECORDS-COMMENTS-CREATE-005                | Returns 401 when not authenticated                                                                                                                                                                                                                                                                                    | ✅     |
| API-TABLES-RECORDS-COMMENTS-CREATE-006                | Returns 404 for a non-existent record                                                                                                                                                                                                                                                                                 | ✅     |
| API-TABLES-RECORDS-COMMENTS-CREATE-007                | Returns 404 when the record belongs to another user (anti-enumeration)                                                                                                                                                                                                                                                | ✅     |
| API-TABLES-RECORDS-COMMENTS-CREATE-008                | Returns **404, not 403**, when the user lacks read permission (S1)                                                                                                                                                                                                                                                    | ✅     |
| API-TABLES-RECORDS-COMMENTS-CREATE-009                | Auto-injects the author `user_id` from the session                                                                                                                                                                                                                                                                    | ✅     |
| API-TABLES-RECORDS-COMMENTS-CREATE-010                | Response includes author metadata (name, email, image)                                                                                                                                                                                                                                                                | ✅     |
| API-TABLES-RECORDS-COMMENTS-CREATE-011                | A comment naming more than 50 distinct people across its markup and mentions is refused with a 400 naming the limit                                                                                                                                                                                                   | ✅     |
| API-TABLES-RECORDS-COMMENTS-CREATE-012                | A file attached to a comment downloads for whoever may read the record's comments, and answers 404 to a signed-in reader who may not and to a visitor                                                                                                                                                                 | ✅     |
| API-TABLES-RECORDS-COMMENTS-CREATE-013                | A comment's file and its thumbnail answer a signed-out visitor 404 wherever the thread is closed to her, a table everyone reads included, and 200 only once the comment is published where she may read it                                                                                                            | ✅     |
| API-TABLES-RECORDS-COMMENTS-CREATE-014                | A comment's file needs a usable name: a file named only dots or with no name is refused with 400 and nothing is kept, and an empty part with no name, as a form sends when no file was chosen, is no file at all                                                                                                      | ✅     |
| API-TABLES-RECORDS-COMMENTS-CREATE-015                | A comment post with files is admitted as a form upload is, on SQLite and PostgreSQL: a caller who may not attach is held to the body limit, a writer's file may pass it up to the file cap, a post arriving while others hold the upload room is refused with 503 and `Retry-After`, and a refused post keeps nothing | ✅     |
| API-TABLES-RECORDS-COMMENTS-CREATE-016                | A comment's image has one thumbnail, the width the thread asks for: never wider than the image, served as WebP, and the same bytes whatever other width is asked                                                                                                                                                      | ✅     |
| API-TABLES-RECORDS-COMMENTS-CREATE-017                | A comment's file and its thumbnail follow the record, on SQLite and PostgreSQL: 404 to its author and to an admin while the record is in the trash, as the comment itself, 200 again once it is restored, and 404 once it is deleted for good                                                                         | ✅     |
| API-TABLES-RECORDS-COMMENTS-UPDATE-001                | Returns 200 with the updated comment                                                                                                                                                                                                                                                                                  | ✅     |
| API-TABLES-RECORDS-COMMENTS-UPDATE-002                | Updates `@[<userId>]` mention markup in content                                                                                                                                                                                                                                                                       | ✅     |
| API-TABLES-RECORDS-COMMENTS-UPDATE-003                | Returns 400 when content is empty                                                                                                                                                                                                                                                                                     | ✅     |
| API-TABLES-RECORDS-COMMENTS-UPDATE-004                | Returns 400 when content exceeds max length                                                                                                                                                                                                                                                                           | ✅     |
| API-TABLES-RECORDS-COMMENTS-UPDATE-005                | Returns 401 when not authenticated                                                                                                                                                                                                                                                                                    | ✅     |
| API-TABLES-RECORDS-COMMENTS-UPDATE-006                | Returns **404, not 403**, when the user is not the comment author (S1)                                                                                                                                                                                                                                                | ✅     |
| API-TABLES-RECORDS-COMMENTS-UPDATE-007                | Returns 404 for a non-existent comment                                                                                                                                                                                                                                                                                | ✅     |
| API-TABLES-RECORDS-COMMENTS-UPDATE-008                | Returns 404 when the comment's record belongs to another user                                                                                                                                                                                                                                                         | ✅     |
| API-TABLES-RECORDS-COMMENTS-UPDATE-009                | Returns 404 for a soft-deleted comment (deleted comments cannot be edited)                                                                                                                                                                                                                                            | ✅     |
| API-TABLES-RECORDS-COMMENTS-UPDATE-010                | Response includes author metadata                                                                                                                                                                                                                                                                                     | ✅     |
| API-TABLES-RECORDS-COMMENTS-UPDATE-011                | The edited comment carries its resolved mentions, as the created one does                                                                                                                                                                                                                                             | ✅     |
| API-TABLES-RECORDS-COMMENTS-DELETE-001                | Returns 204 No Content when the author deletes their own comment                                                                                                                                                                                                                                                      | ✅     |
| API-TABLES-RECORDS-COMMENTS-DELETE-002                | Admin can delete another user's comment (204)                                                                                                                                                                                                                                                                         | ✅     |
| API-TABLES-RECORDS-COMMENTS-DELETE-003                | Returns 401 when not authenticated                                                                                                                                                                                                                                                                                    | ✅     |
| API-TABLES-RECORDS-COMMENTS-DELETE-004                | Returns **404, not 403**, when a non-admin deletes another user's comment (S1)                                                                                                                                                                                                                                        | ✅     |
| API-TABLES-RECORDS-COMMENTS-DELETE-005                | Returns 404 for a non-existent comment                                                                                                                                                                                                                                                                                | ✅     |
| API-TABLES-RECORDS-COMMENTS-DELETE-006                | Returns 404 when the comment's record belongs to another user                                                                                                                                                                                                                                                         | ✅     |
| API-TABLES-RECORDS-COMMENTS-DELETE-007                | Returns 404 for an already-deleted comment                                                                                                                                                                                                                                                                            | ✅     |
| API-TABLES-RECORDS-COMMENTS-DELETE-008                | Soft-deletes by default (sets `deleted_at`)                                                                                                                                                                                                                                                                           | ✅     |
| API-TABLES-RECORDS-COMMENTS-DELETE-009                | A deleted comment is hidden from subsequent GET and list responses                                                                                                                                                                                                                                                    | ✅     |
| API-TABLES-RECORDS-COMMENTS-DELETE-010                | Deleting a comment removes its files: their address answers 404, its author included, and storage keeps neither their entry nor their bytes                                                                                                                                                                           | ✅     |
| API-TABLES-RECORDS-COMMENTS-DELETE-011                | A record deleted for good takes its comments with it, their files and the files' bytes included, whether it is deleted alone, purged, deleted in a batch, removed with the record it belongs to or swept by its table's retention; a record in the trash keeps its own, on SQLite and PostgreSQL                      | ✅     |
| API-RECORDS-RECORD-HISTORY-COMMENT-WRITE-REGRESSION   | User creates, edits, and deletes comments                                                                                                                                                                                                                                                                             | ✅     |
| API-RECORDS-RECORD-HISTORY-COMMENT-WRITE-REGRESSION-2 | A comment caps its mentions at 50 and answers an edit with its resolved mentions                                                                                                                                                                                                                                      | ✅     |

#### Limits

- A mention notifies nobody by itself: `mentions[]` feeds the comment-posted automation trigger.
- Creating, editing or deleting a comment adds no entry to the record's change history.
- A comment is only soft-deleted: there is no permanent delete for a single comment.

### Implementation References

- E2E spec: `specs/records-api/record-history/comment-write.spec.ts`

---

## US-RECORDS-API-RECORD-HISTORY-COMMENT-READ-AND-HISTORY: Comment read and history

**As a** developer,
**I want to** list comments, retrieve specific comments, and view the change history of a record,
**so that** users can see discussion threads, individual comments, and a complete audit trail of who changed what and when.

### API Request

```
GET /api/tables/1/records/123/comments
GET /api/tables/1/records/123/comments/1
GET /api/tables/1/records/123/history
```

### Response

```json
{
  "history": [
    {
      "id": 1,
      "action": "update",
      "changes": {
        "status": { "from": "pending", "to": "approved" }
      },
      "user": { "id": 1, "name": "Alice" },
      "timestamp": "2025-01-15T10:30:00Z"
    }
  ],
  "total": 1
}
```

### Configuration

> **Note**: History is tracked automatically for all tables and has no configuration.

### Acceptance Criteria

| Spec ID                                                          | Criterion                                                                                                                                                                                                                                                                             | Status |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-TABLES-RECORDS-COMMENTS-LIST-001                             | Returns 200 OK with array of comments                                                                                                                                                                                                                                                 | ✅     |
| API-TABLES-RECORDS-COMMENTS-LIST-002                             | Returns 200 OK with empty array when no comments                                                                                                                                                                                                                                      | ✅     |
| API-TABLES-RECORDS-COMMENTS-LIST-003                             | Returns 401 Unauthorized when the caller is not authenticated                                                                                                                                                                                                                         | ✅     |
| API-TABLES-RECORDS-COMMENTS-LIST-004                             | Returns 404 Not Found when the record does not exist                                                                                                                                                                                                                                  | ✅     |
| API-TABLES-RECORDS-COMMENTS-LIST-005                             | Excludes soft-deleted comments from the list by default                                                                                                                                                                                                                               | ✅     |
| API-TABLES-RECORDS-COMMENTS-LIST-006                             | Includes `user` metadata (id, name) with each comment, never `user.email`                                                                                                                                                                                                             | ✅     |
| API-TABLES-RECORDS-COMMENTS-LIST-007                             | Supports pagination with `limit` and `offset`, returning `pagination` totals                                                                                                                                                                                                          | ✅     |
| API-TABLES-RECORDS-COMMENTS-LIST-008                             | Supports sorting by `createdAt` (`sort=createdAt:asc` returns oldest first)                                                                                                                                                                                                           | ✅     |
| API-TABLES-RECORDS-COMMENTS-LIST-009                             | Includes `createdAt` and `updatedAt` timestamps for each comment                                                                                                                                                                                                                      | ✅     |
| API-TABLES-RECORDS-COMMENTS-LIST-010                             | Returns **404, not 403**, when the caller lacks read permission (S1)                                                                                                                                                                                                                  | ✅     |
| API-TABLES-RECORDS-COMMENTS-LIST-011                             | Exposes commenter user.name but never user.email to non-admin readers                                                                                                                                                                                                                 | ✅     |
| API-TABLES-RECORDS-COMMENTS-LIST-012                             | The comment list and get-by-id read gates honour a `group:` grant                                                                                                                                                                                                                     | ✅     |
| API-TABLES-RECORDS-COMMENTS-GET-001                              | Returns 200 OK with comment details                                                                                                                                                                                                                                                   | ✅     |
| API-TABLES-RECORDS-COMMENTS-GET-002                              | Returns 404 Not Found for a non-existent comment                                                                                                                                                                                                                                      | ✅     |
| API-TABLES-RECORDS-COMMENTS-GET-003                              | Returns 401 Unauthorized when the caller is not authenticated                                                                                                                                                                                                                         | ✅     |
| API-TABLES-RECORDS-COMMENTS-GET-004                              | Returns 200 for a caller with role-based read access to the comment                                                                                                                                                                                                                   | ✅     |
| API-TABLES-RECORDS-COMMENTS-GET-005                              | Returns 404 Not Found for non-existent record                                                                                                                                                                                                                                         | ✅     |
| API-TABLES-RECORDS-COMMENTS-GET-006                              | Returns 404 for a caller without read permission on the record (S1 anti-enumeration)                                                                                                                                                                                                  | ✅     |
| API-TABLES-RECORDS-COMMENTS-GET-007                              | Shows an updated timestamp (`updatedAt` later than `createdAt`) for edited comments                                                                                                                                                                                                   | ✅     |
| API-ACTIVITY-RECORD-HISTORY-001                                  | Returns 200 OK with chronological history entries                                                                                                                                                                                                                                     | ✅     |
| API-ACTIVITY-RECORD-HISTORY-002                                  | Returns 401 when the user is not authenticated                                                                                                                                                                                                                                        | ✅     |
| API-ACTIVITY-RECORD-HISTORY-003                                  | Returns 404 when the table does not exist                                                                                                                                                                                                                                             | ✅     |
| API-ACTIVITY-RECORD-HISTORY-004                                  | Returns 404 when the record does not exist                                                                                                                                                                                                                                            | ✅     |
| API-ACTIVITY-RECORD-HISTORY-005                                  | Returns an empty history array when no activities exist                                                                                                                                                                                                                               | ✅     |
| API-ACTIVITY-RECORD-HISTORY-006                                  | Includes `user` metadata for each activity                                                                                                                                                                                                                                            | ✅     |
| API-ACTIVITY-RECORD-HISTORY-007                                  | Excludes activities older than 1 year (retention policy)                                                                                                                                                                                                                              | ✅     |
| API-ACTIVITY-RECORD-HISTORY-008                                  | Supports pagination for record history via `limit` and `offset`                                                                                                                                                                                                                       | ✅     |
| API-ACTIVITY-RECORD-HISTORY-009                                  | Shows the complete record lifecycle including the delete action                                                                                                                                                                                                                       | ✅     |
| API-ACTIVITY-RECORD-HISTORY-010                                  | Returns 401 Unauthorized when the user is not authenticated                                                                                                                                                                                                                           | ✅     |
| API-RECORDS-RECORD-HISTORY-COMMENT-READ-AND-HISTORY-REGRESSION   | User lists comments, retrieves a comment, and views record history                                                                                                                                                                                                                    | ✅     |
| API-ACTIVITY-RECORD-HISTORY-011                                  | A record history answers by the table name as it does by the table id                                                                                                                                                                                                                 | ✅     |
| API-RECORDS-RECORD-HISTORY-COMMENT-READ-AND-HISTORY-REGRESSION-3 | A script reads a task history by the table name                                                                                                                                                                                                                                       | ✅     |
| API-ACTIVITY-RECORD-HISTORY-012                                  | A record's history leaves out every field the caller's field rules keep them from reading (the field name and its before and after values) while still showing the changes to the fields they may read                                                                                | ✅     |
| API-ACTIVITY-RECORD-HISTORY-013                                  | A record the table's row-level read rule hides from the caller answers **404** on its history, exactly as a read of the record does                                                                                                                                                   | ✅     |
| API-ACTIVITY-RECORD-HISTORY-014                                  | A record in a table the caller's role may not read answers **404** on its history, exactly as a read of the record does                                                                                                                                                               | ✅     |
| API-RECORDS-RECORD-HISTORY-COMMENT-READ-AND-HISTORY-REGRESSION-4 | A record history answers to the table, row and field read rules                                                                                                                                                                                                                       | ✅     |
| API-TABLES-RECORDS-COMMENTS-GET-008                              | A comment fetched by id carries the same resolved mentions as the thread: the people its markup names who can read the record, by their current name                                                                                                                                  | ✅     |
| API-RECORDS-RECORD-HISTORY-COMMENT-READ-AND-HISTORY-REGRESSION-5 | A comment read on its own resolves its mentions as the thread does                                                                                                                                                                                                                    | ✅     |
| API-ACTIVITY-RECORD-HISTORY-015                                  | Each history entry names who made the change in a flat `userName`, the same name its `user` carries, and holds `null` when no person made it                                                                                                                                          | ✅     |
| API-ACTIVITY-RECORD-HISTORY-016                                  | `sort=createdAt:desc` answers a record's history newest first; asking for nothing, or for `createdAt:asc`, keeps it oldest first                                                                                                                                                      | ✅     |
| API-ACTIVITY-RECORD-HISTORY-017                                  | A record history pages by `page` number as it does by `offset`, newest-first order included, and carries the whole history's size in a top-level `total`                                                                                                                              | ✅     |
| API-ACTIVITY-RECORD-HISTORY-018                                  | On a table whose field rules leave a reader's role no field to read, a reader the records list admits to no row gets, on the history of a row of it, the same 404 as for a missing record, by table id and by table name                                                              | ✅     |
| API-ACTIVITY-RECORD-HISTORY-019                                  | A reader the records list admits only to the rows a grant opens reads the history of a granted row, and gets the missing-record 404 on the history of any other row                                                                                                                   | ✅     |
| API-ACTIVITY-RECORD-HISTORY-020                                  | A reader the records list admits to a row through a grant reads, in its history, exactly the fields her list returns for that row, before and after values alike                                                                                                                      | ✅     |
| API-RECORDS-RECORD-HISTORY-COMMENT-READ-AND-HISTORY-REGRESSION-6 | A record page reads its history as sentences, newest first, a page at a time                                                                                                                                                                                                          | ⏳     |
| API-ACTIVITY-RECORD-HISTORY-021                                  | A record history refuses a `limit` that is not a whole number from 1 to 100, or an `offset` that is not a whole number from 0, with 400 and a validation error naming the parameter; an empty or absent one keeps its meaning, and a record the caller cannot reach still answers 404 | ✅     |
| API-TABLES-RECORDS-COMMENTS-LIST-013                             | A comment list refuses a `limit` that is not a whole number from 1 to 100, or an `offset` that is not a whole number from 0, with 400 and a validation error naming the parameter; an empty or absent one keeps its meaning, and a record the caller cannot reach still answers 404   | ✅     |
| API-TABLES-RECORDS-COMMENTS-LIST-014                             | Comments stamped with the same millisecond are listed in the order they were written under `createdAt:asc` and in the reverse order under `createdAt:desc`, the same on every read                                                                                                    | ✅     |
| API-TABLES-RECORDS-COMMENTS-LIST-015                             | A record's comment count answers its published comments, the same number to its author and to a moderator, alone or in a batch of reads, and 404 to a reader who may not read the record                                                                                              | ✅     |
| API-TABLES-RECORDS-COMMENTS-LIST-016                             | A record's comment count is never kept by a cache: it answers `Cache-Control: private, no-store`                                                                                                                                                                                      | ✅     |

### A history a page can draw (`-015` to `-017`)

A record page reads this endpoint through a list bound to a system source. Its row template reaches flat keys only, its "load more" asks for the next page by number and stops when it has read the total it was given, and a history panel reads newest first. So each entry carries its actor's name flatly beside the nested `user`, `sort=createdAt:desc` turns the order around, `page` is read as `offset = (page - 1) × limit` when no `offset` is given, and the answer carries `total` at its top as well as in `pagination`. Each is opt-in or additive: a caller asking for nothing new reads exactly the history it read before, oldest first.

### By name or by id (`-011`)

Every records route accepts a table's name or its numeric id. The history route resolves the table the way its siblings do, and answers the same history either way.

### Read rules apply to history (`-012`..`-014`)

A history entry carries the record's full row before and after each write (`changes.before` / `changes.after`), so reading it is reading the record. The history route applies the same three gates as `GET /records/:id` — table read grant, then row-level read rule (both answering 404), then the field read rules projecting every `before` / `after` / flat change object.

### The history admits the rows the records list admits (`-018`, `-019`)

A history entry is its row's values at a moment, so a record's history admits exactly the rows the records list admits its reader. On a table whose field rules leave a reader's own role no field to read, the history of a row no grant opens to her answers as the history of a row that does not exist: `404` with the same body.

### A page window is a whole number the list can name (`HISTORY-021`, `LIST-013`)

The comment list and the record history take the window the records list takes. `limit`, when given, is a whole number from 1 to 100; `offset`, when given, is a whole number from 0. Anything else is the caller's mistake, answered `400` with `code: VALIDATION_ERROR` and a message naming the parameter (`Invalid limit: abc. Must be an integer between 1 and 100.`), the same words the records list uses. An empty or absent parameter keeps its meaning: no `limit` still returns the whole thread or the whole history. The history's `page` keeps the records list's reading too: one that is not a positive whole number is ignored. The check runs after authentication and the record's read gate, so a record the caller cannot reach answers its `404` whatever the query says.

### One comment reads like the thread (`GET-008`)

The list and create responses carry, per comment, `mentions: [{ id, name }]`. `GET …/comments/:commentId` carries the same resolved `mentions` as the list, and the published response schema describes the `{ comment }` envelope the route answers.

### Implementation References

- E2E spec: `specs/records-api/record-history/comment-read-and-history.spec.ts`
- History route: `src/presentation/api/tables/activity-handlers.ts` `handleGetRecordHistory` → `src/application/use-cases/tables/activity-programs.ts` `getRecordHistoryProgram`. It applies the gates of the single-record read path, `src/presentation/api/tables/record-read-handlers.ts` (table gate, row-level read via `row-level-read-helpers.ts`, field filtering).

---

## US-RECORDS-API-RECORD-HISTORY-COMMENT-PERMISSION-ENFORCEMENT: Comment permission enforcement

**As a** developer,
**I want to** control which roles can comment on a table via `permissions.comment`, and make a table
with no comment grant non-commentable,
**so that** I can declare "post-it" tables: readable but not discussable.

> **Decision**: DEC-046.

### Behavior

The comment endpoints enforce `permissions.comment`: a role must be granted `comment` to post, and a
table with neither a `comments` block nor a `comment` grant is non-commentable. Denials return
**404** (S1 anti-enumeration).

### Acceptance Criteria

| Spec ID                                                                | Criterion                                                                                                                                                                                                                                                                                  | Status |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| API-TABLES-RECORDS-COMMENTS-PERMISSION-001                             | A readable table with no comment grant rejects a comment with 404                                                                                                                                                                                                                          | ✅     |
| API-TABLES-RECORDS-COMMENTS-PERMISSION-002                             | A table that grants comment to a role accepts a comment from that role                                                                                                                                                                                                                     | ✅     |
| API-TABLES-RECORDS-COMMENTS-PERMISSION-003                             | A role that can read but is not in the comment grant is rejected with 404                                                                                                                                                                                                                  | ✅     |
| API-TABLES-RECORDS-COMMENTS-PERMISSION-004                             | A `group:` grant on read AND comment admits a member the bare role never names                                                                                                                                                                                                             | ✅     |
| API-RECORDS-RECORD-HISTORY-COMMENT-PERMISSION-ENFORCEMENT-REGRESSION   | Comment-ability follows `permissions.comment`, not read                                                                                                                                                                                                                                    | ✅     |
| API-TABLES-RECORDS-COMMENTS-PERMISSION-005                             | A record the row-level read rule hides answers its comment list with the same 404 as a missing record                                                                                                                                                                                      | ✅     |
| API-TABLES-RECORDS-COMMENTS-PERMISSION-006                             | A comment on a record the row-level read rule hides answers 404 by id, as on a missing record                                                                                                                                                                                              | ✅     |
| API-TABLES-RECORDS-COMMENTS-PERMISSION-007                             | Posting on a record the row-level read rule hides answers 404, as on a missing record, and stores nothing                                                                                                                                                                                  | ✅     |
| API-TABLES-RECORDS-COMMENTS-PERMISSION-008                             | An author editing their comment on a record the row-level read rule now hides answers 404 and changes nothing                                                                                                                                                                              | ✅     |
| API-TABLES-RECORDS-COMMENTS-PERMISSION-009                             | An author deleting their comment on a record the row-level read rule now hides answers 404 and deletes nothing                                                                                                                                                                             | ✅     |
| API-TABLES-RECORDS-COMMENTS-PERMISSION-010                             | Marking read the thread of a record the row-level read rule hides answers 404, as on a missing record                                                                                                                                                                                      | ✅     |
| API-TABLES-RECORDS-COMMENTS-PERMISSION-011                             | The mention picker of a record the row-level read rule hides answers 404 and names nobody                                                                                                                                                                                                  | ✅     |
| API-TABLES-RECORDS-COMMENTS-PERMISSION-012                             | A comment on a hidden record stays hidden when its URL names a record the caller can read                                                                                                                                                                                                  | ✅     |
| API-RECORDS-RECORD-HISTORY-COMMENT-PERMISSION-ENFORCEMENT-REGRESSION-3 | Every comment route answers a record the row-level read rule hides exactly as a missing record                                                                                                                                                                                             | ✅     |
| API-TABLES-RECORDS-COMMENTS-PERMISSION-013                             | On a table that also declares a row-level read rule, the comment thread of a record the rule shows a member honours their `group:` read grant                                                                                                                                              | ✅     |
| API-RECORDS-RECORD-HISTORY-COMMENT-PERMISSION-ENFORCEMENT-REGRESSION-4 | A `group:` grant reaches the comment thread of a table with a row-level read rule                                                                                                                                                                                                          | [x]    |
| API-TABLES-RECORDS-COMMENTS-PERMISSION-014                             | The mention picker offers a person who reads the record through a `user_access` role, and never one whose grant the row-level rule keeps from that record                                                                                                                                  | ✅     |
| API-RECORDS-RECORD-HISTORY-COMMENT-PERMISSION-ENFORCEMENT-REGRESSION-5 | The mention audience is the records API audience                                                                                                                                                                                                                                           | ✅     |
| API-TABLES-RECORDS-COMMENTS-PERMISSION-015                             | On a table with row-level rules, the comment thread of a record admits each caller exactly as the record does (a role her assignment gives her included) and keeps only the comments of the callers it admits                                                                              | ✅     |
| API-TABLES-RECORDS-COMMENTS-PERMISSION-016                             | On a table whose field rules leave a reader's role no field to read, a reader the records list admits to no row gets, on every comment route of a row of it (list, one comment, create, edit, delete, mark read, mention picker), the same 404 as for a missing record, and no write lands | ✅     |
| API-TABLES-RECORDS-COMMENTS-PERMISSION-017                             | A reader the records list admits only to the rows a grant opens reads and writes the thread of a granted row, and gets the missing-record 404 on every comment route of any other row, including a comment of another row addressed through a granted row's URL                            | ✅     |
| API-TABLES-RECORDS-COMMENTS-PERMISSION-018                             | The mention picker of a row offers only the people the records list admits to that row: a reader the list admits to no row of the table, or to other rows only, is never offered                                                                                                           | ✅     |
| API-TABLES-RECORDS-COMMENTS-PERMISSION-019                             | A comment naming someone the records list does not admit to its row keeps only the people it admits as mentions, in the comment's answer, in its thread and in the mentions and addresses a comment automation receives                                                                    | ✅     |
| API-TABLES-RECORDS-COMMENTS-PERMISSION-020                             | On an app without auth, a visitor who edits or deletes a comment on a record she may read is answered exactly as for a comment that does not exist, and the comment is unchanged                                                                                                           | ✅     |
| API-TABLES-RECORDS-COMMENTS-PERMISSION-021                             | A reader of a record outside the table's comment readers is answered every comment route as a record that does not exist, is never offered or reached as a mention, while the team reads and writes the thread                                                                             | ✅     |

### The thread answers to the row-level read rule (`-005`..`-012`)

A comment thread is part of its record: its comments, its read-state, and its mention picker — which lists the people who can read the record.

The contract: every comment route — list, get by id, create, edit, delete, mark read, and the mention picker — applies the same gates as `GET /api/tables/:tableId/records/:recordId`: the table's read grant, then its row-level read rule against the record as it stands. A record the rule hides answers exactly as a record that does not exist: `404` with the same body, and no write takes effect. An admin, whom row rules do not scope, is unaffected.

The routes that address one comment (read, edit, delete) carry a record id in their path, but resolve the comment by its id alone. The gate therefore judges the record the comment belongs to: a comment on a hidden record, addressed through the URL of a record the caller can read, answers the same 404 (`-012`).

### The thread admits the rows the records list admits (`-016`..`-019`)

On a table whose field rules, scope or write-only fields decide what a reader receives, a reader whose own role reads no field of the table is admitted by the records list only to the rows a grant opens to her under a role that reads one; with no such grant the list answers the whole table as one that does not exist. A comment thread is part of its row, so every comment route asks the same question as the list: a row the list does not admit answers exactly as a row that does not exist — `404` with the same body — and no comment is created, edited, deleted or marked read on it. A row the list admits keeps its thread readable and writable as before. Its mention picker and a posted comment's mentions ask the same question for each person named: someone the list does not admit to the row is never offered, and a mention of them is dropped from the comment and from what a comment automation receives (`-018`, `-019`). This holds on a table that declares no row-level read rule: the field rules and the grants alone decide.

### Implementation References

- Schema: `src/domain/models/app/tables/permissions.ts` (`comment` permission)
- E2E spec: `specs/records-api/record-history/comment-permission-enforcement.spec.ts`
- Row-level gate (`-005`..`-012`): the history route's `checkHistoryReadGate` in `src/presentation/api/tables/activity-handlers.ts`, built from `resolveGuardForTable` / `recordPassesPredicate` (`row-level-guard.ts`) and `checkGetReadGate` / `NOT_FOUND_RESPONSE` (`row-level-read-helpers.ts`).

---

## US-RECORDS-API-RECORD-HISTORY-COMMENT-READ-AND-UNREAD-STATE: Comment read and unread state

**As a** developer,
**I want to** opt a table's comments into per-user read/unread tracking via `comments.readTracking`,
**so that** I can build an "unread comments" inbox, e.g. on a support team's dashboard.

> **Decision**: DEC-045.

### Behavior

When a table sets `comments.readTracking: true`, the comment read response carries a per-user
`unreadCount` (comments the user has not yet read; the user's own comments never count), and a
per-record `POST /api/tables/:tableId/records/:recordId/comments/read` endpoint marks the record's
comments read for the current user. Read-state is per-user and isolated. The `readTracking` flag is
in `src/domain/models/app/tables/comments.ts`. Default is off: without opt-in, no `unreadCount` is
returned.

### Acceptance Criteria

| Spec ID                                                             | Criterion                                                                                                   | Status |
| ------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- | ------ |
| API-TABLES-RECORDS-COMMENTS-READ-STATE-001                          | The read response carries a per-user unreadCount for unread comments                                        | ✅     |
| API-TABLES-RECORDS-COMMENTS-READ-STATE-002                          | A user's own comments never count as unread to themselves                                                   | ✅     |
| API-TABLES-RECORDS-COMMENTS-READ-STATE-003                          | POST .../comments/read marks a record's comments read for the current user                                  | ✅     |
| API-TABLES-RECORDS-COMMENTS-READ-STATE-004                          | Read-state is per-user (marking read for one user does not affect another)                                  | ✅     |
| API-TABLES-RECORDS-COMMENTS-READ-STATE-005                          | Read/unread tracking is opt-in via `comments.readTracking`                                                  | ✅     |
| API-TABLES-RECORDS-COMMENTS-READ-STATE-006                          | The mark-read gate honours a `group:` grant                                                                 | ✅     |
| API-TABLES-RECORDS-COMMENTS-READ-STATE-007                          | The unread count and mark-read give the same answer whether the table is addressed by its id or by its name | ✅     |
| API-TABLES-RECORDS-COMMENTS-READ-STATE-008                          | Opening a read-tracked thread in the built-in comments component marks its comments read for the reader     | ✅     |
| API-RECORDS-RECORD-HISTORY-COMMENT-READ-AND-UNREAD-STATE-REGRESSION | Opt-in unread counts rise, mark-read clears them, isolated per user                                         | ✅     |

### Implementation References

- Schema: `src/domain/models/app/tables/comments.ts` (`readTracking` opt-in flag)
- E2E spec: `specs/records-api/record-history/comment-read-and-unread-state.spec.ts`

---

## US-RECORDS-API-RECORD-HISTORY-VERSIONS: Record versions, restored and named

**As a** developer,
**I want to** let the people who edit a record bring it back to an earlier version and give a version a name,
**so that** a mistaken edit is undone in one step, without retyping the values, and the version a team agreed on can be found again.

> **Decision**: DEC-1534.

### API Request

```
POST /api/tables/plans/records/12/history/6f1c2a9e-1d3b-4f3e-9a51-2b7c9e0d4f11/restore
PUT  /api/tables/plans/records/12/history/6f1c2a9e-1d3b-4f3e-9a51-2b7c9e0d4f11/label
GET  /api/tables/plans/records/12/history?named=true
```

```json
{ "label": "Before the board review" }
```

### Response

```json
{
  "id": "12",
  "fields": { "title": "Q4 launch plan", "status": "draft" },
  "restoredFrom": "6f1c2a9e-1d3b-4f3e-9a51-2b7c9e0d4f11",
  "restoredFields": ["status", "title"],
  "skippedFields": ["sign_off"]
}
```

### Behaviour

**A version is a history entry's record.** A record's history already keeps each write's values. A version is the record as it stood just after one entry a create, an update or a restore left: each field holds the value the latest entry up to that one recorded. Each entry now carries its `id`, its `label` (the version's name, or `null`) and, when a restore wrote it, `restoredFrom`.

**A restore is an update.** It writes, as one update, the version's value of each field its caller may read whole and may write, and that differs from today. It meets every rule an update meets: the update grant and the row rule, each field's write rule, a record lock and an approval freeze, the business rules, unique values, link checks and date-dependency moves. It is one transaction, and its history entry, automations, webhooks and realtime notices follow the commit. Ids, stamps, computed fields, attachments, signatures, buttons, write-only fields and links kept in a link table are never written by a restore. A version equal to the record writes nothing.

**What the caller learns.** The answer lists the fields written and the fields she may read that it left (she may not write them, or a restore never writes their kind). A field she may not read is never written by her restore and never named. Every refusal that could tell a hidden record or entry from a missing one is the same 404.

**Names.** Someone who may update the record names a version (at most 100 characters) or removes its name; `?named=true` lists the named versions.

**The version the history shows.** A restore reads a version exactly as the history shows it to the same person: the fields she may read whole there are the fields it may restore or list. A value the history kept masked, because its field was write-only when the change was made, is no value of that version: a restore never writes it, even once the field has become readable.

**A name is not a lock.** Naming changes no value of the record, so a lock rule or an approval freeze does not stop it: whoever may update the record names its versions. A name is part of the record's history and is kept without the person who typed it; it goes when its entry goes, after a year or with the record.

### Acceptance Criteria

| Spec ID                                        | Criterion                                                                                                                                                                                                                                       | Status |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-TABLES-RECORDS-VERSIONS-001                | Restoring an earlier version writes its values back as a new change: the record reads as it did then, its history gains one entry naming the version restored, and the earlier entries stay as they were                                        | ✅     |
| API-TABLES-RECORDS-VERSIONS-002                | A restore writes only the fields its caller may read and write: a field she may not read keeps today's value and is named nowhere in the answer, and a field she may read but not write is listed as left                                       | ✅     |
| API-TABLES-RECORDS-VERSIONS-003                | A restore is answered with the same 404 as a missing record for a record the row rule hides, an entry of another record, an unknown entry and a reader who may not update, and with 401 when signed out                                         | ✅     |
| API-TABLES-RECORDS-VERSIONS-004                | Restoring or naming a version a deletion left is refused with 400 pointing to the trash, and a restore that would repeat another record's unique value is refused with 409 and changes nothing                                                  | ✅     |
| API-TABLES-RECORDS-VERSIONS-005                | Someone who may update the record names and renames a version, the history shows each name, `named=true` lists only named versions, a name over 100 characters is refused, and a reader may not name one                                        | ✅     |
| API-TABLES-RECORDS-VERSIONS-006                | Rich text restored from a version is stored and served cleaned, in the record and in its history: a link keeps its address, takes the fixed `rel` and loses its `class` and `id`                                                                | ✅     |
| API-TABLES-RECORDS-VERSIONS-007                | A version of a record that a lock rule holds can still be named by someone who may update it, while restoring that version is refused as an update of the record is                                                                             | ✅     |
| API-TABLES-RECORDS-VERSIONS-008                | A value the history kept masked, because its field was write-only when the change was made, is never written back by a restore, even once the field has become readable                                                                         | ✅     |
| API-TABLES-RECORDS-VERSIONS-009                | Restoring a version that holds a value for one of the record's own dates (`created_at`, `updated_at`, `deleted_at`) writes the other fields back and leaves those dates to the engine: the record stays live and its change time is the restore | ✅     |
| API-TABLES-RECORDS-VERSIONS-010                | Restoring a version never touches a file field: it removes no file and names none again, whether or not its caller may download the file, and the answer lists the field as left                                                                | ✅     |
| API-RECORDS-RECORD-HISTORY-VERSIONS-REGRESSION | A planning team brings a plan back to the version it named before a review, sees a field it may not read left alone, and finds the restore in the plan's history                                                                                | ✅     |

### Implementation References

- **Decision**: `docs/user-stories/decisions.md` DEC-1534
- **Wire schemas**: `src/domain/models/api/tables/record-versions.ts` (the restore), `src/domain/models/api/tables/label.ts` (a version's name), the entry's `id`, `label` and `restoredFrom` in `src/domain/models/api/tables/comments.ts`
- **E2E Spec**: `specs/records-api/record-history/record-versions-restored-and-named.spec.ts`
- **History route**: `src/presentation/api/tables/activity-handlers.ts` (`checkRecordReadGate`), `src/application/use-cases/tables/activity-programs.ts`
- **Update pipeline a restore runs through**: `src/presentation/api/tables/record-write-handlers.ts` (`updateGates`, `filterAllowedFieldsWithRole`, `validateUpdateComputedFields`, `checkedUpdateValues`, `updateResponse`)
- **Unit contracts**: the restore's field read verdict and the history's are one function asked with the same callers (the reader, then each role a record grant gives her); entries are replayed and listed in the order they were written, by a sequence number, so two entries of one millisecond keep their order

---

## Coverage Summary

| User Story                                                   | Title                                                      | Spec Count            | Status   |
| ------------------------------------------------------------ | ---------------------------------------------------------- | --------------------- | -------- |
| US-RECORDS-API-RECORD-HISTORY-COMMENT-WRITE                  | Comment write operations (create, update, delete)          | 29                    | Complete |
| US-RECORDS-API-RECORD-HISTORY-COMMENT-READ-AND-HISTORY       | Comment reads and record history (list, get, view history) | 27                    | Complete |
| US-RECORDS-API-RECORD-HISTORY-COMMENT-PERMISSION-ENFORCEMENT | Comment permission enforcement (`permissions.comment`)     | 3                     | Complete |
| US-RECORDS-API-RECORD-HISTORY-COMMENT-READ-AND-UNREAD-STATE  | Per-user comment read/unread state (`readTracking`)        | 5                     | Complete |
| US-RECORDS-API-RECORD-HISTORY-VERSIONS                       | Record versions, restored and named                        | 10                    | Complete |
| **Total**                                                    |                                                            | **74 + 4 regression** |          |
