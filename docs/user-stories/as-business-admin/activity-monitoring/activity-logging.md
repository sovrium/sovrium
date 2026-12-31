# Activity Logging API

> **Feature Area**: Activity API - System-wide Activity Tracking
> **Schema**: `src/domain/models/app/admin/activity-log-retention.ts`
> **API Routes**: `GET /api/activity`, `GET /api/activity/:activityId`
> **E2E Specs**: `specs/api/activity/`

---

## Overview

Sovrium provides a system-wide activity logging API that tracks all user and system actions across the application. This includes record CRUD operations, authentication events, and administrative actions. The activity log supports filtering, pagination, and retention policies.

---

## US-ACTIVITY-ACTIVITY-LOGGING-001: List Activity Logs

**As a** business admin,
**I want to** retrieve a paginated list of activity logs,
**so that** I can monitor system activity and audit user actions.

### API Request

```
GET /api/activity?page=1&pageSize=20&table=orders&action=update
```

### Response

```json
{
  "activities": [
    {
      "id": "act_123",
      "action": "update",
      "tableName": "orders",
      "recordId": 456,
      "createdAt": "2025-01-15T10:30:00Z",
      "user": { "id": "1", "name": "Alice", "email": "alice@example.com" }
    }
  ],
  "pagination": {
    "total": 150,
    "page": 1,
    "pageSize": 20,
    "totalPages": 8
  }
}
```

### Query Parameters

| Parameter   | Type   | Description                                                           |
| ----------- | ------ | --------------------------------------------------------------------- |
| `page`      | number | Page number (default: 1)                                              |
| `pageSize`  | number | Items per page (default: 50, max: 100)                                |
| `tableName` | string | Filter by table name                                                  |
| `action`    | string | Filter by action type (create/update/delete/restore/permanent_delete) |
| `userId`    | string | Filter by user ID (admin only for other users)                        |
| `startDate` | string | Only entries created at or after this date (ISO 8601)                 |

### Acceptance Criteria

| Spec ID                                 | Criterion                                                                                                                                                                                                                                      | Status |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-ACTIVITY-LIST-001                   | Returns 200 OK with paginated activity logs                                                                                                                                                                                                    | ✅     |
| API-ACTIVITY-LIST-002                   | Returns 401 when user is not authenticated                                                                                                                                                                                                     | ✅     |
| API-ACTIVITY-LIST-003                   | Returns activities filtered by table name                                                                                                                                                                                                      | ✅     |
| API-ACTIVITY-LIST-004                   | Returns activities filtered by action type                                                                                                                                                                                                     | ✅     |
| API-ACTIVITY-LIST-005                   | Returns activities filtered by user ID                                                                                                                                                                                                         | ✅     |
| API-ACTIVITY-LIST-006                   | Returns activities filtered by date range                                                                                                                                                                                                      | ✅     |
| API-ACTIVITY-LIST-007                   | Returns activities sorted by creation date descending                                                                                                                                                                                          | ✅     |
| API-ACTIVITY-LIST-008                   | Supports pagination with page and pageSize parameters                                                                                                                                                                                          | ✅     |
| API-ACTIVITY-LIST-009                   | Returns empty array when no activities exist                                                                                                                                                                                                   | ✅     |
| API-ACTIVITY-LIST-010                   | Returns 400 when page parameter is invalid                                                                                                                                                                                                     | ✅     |
| API-ACTIVITY-LIST-011                   | Returns 400 when pageSize exceeds maximum                                                                                                                                                                                                      | ✅     |
| API-ACTIVITY-LIST-012                   | Includes user metadata in activity logs                                                                                                                                                                                                        | ✅     |
| API-ACTIVITY-LIST-013                   | Excludes activities older than 1 year (retention policy)                                                                                                                                                                                       | ✅     |
| API-ACTIVITY-LIST-014                   | Returns 400 when action filter has invalid value                                                                                                                                                                                               | ✅     |
| API-ACTIVITY-LIST-015                   | Returns 401 Unauthorized when auth is not configured                                                                                                                                                                                           | ✅     |
| API-ACTIVITY-LIST-016                   | Includes null user metadata for system-logged activities                                                                                                                                                                                       | ✅     |
| API-ACTIVITY-LIST-017                   | Allows non-admin user to filter by their own userId                                                                                                                                                                                            | ✅     |
| API-ACTIVITY-LIST-018                   | Returns 404 when non-admin filters by another user's userId (S1 anti-enumeration)                                                                                                                                                              | ✅     |
| API-ACTIVITY-LIST-019                   | Allows admin to filter by any userId                                                                                                                                                                                                           | ✅     |
| APP-ACTIVITY-LOGGING-LIST-SQLITE-001    | Lists paginated activity logs from `system_activity_logs` under the SQLite engine, sorted DESC by `created_at`, with the same `{ activities, pagination }` shape as Postgres                                                                   | ✅     |
| APP-ACTIVITY-LOGGING-LIST-RETENTION-001 | Excludes activities whose `created_at` is older than 1 year from the response and reflects the post-filter count in `pagination.total` (explicit-id re-assertion of the 1-year retention policy, complementing API-ACTIVITY-LIST-013)          | ✅     |
| API-ACTIVITY-LIST-REGRESSION            | User can retrieve and filter activity logs                                                                                                                                                                                                     | ✅     |
| API-ACTIVITY-LIST-020                   | A member's activity list leaves out the entries of tables and rows she may not read, and names another actor without her email                                                                                                                 | ✅     |
| API-ACTIVITY-LIST-REGRESSION-2          | The activity list is narrowed to what the records API shows the reader                                                                                                                                                                         | ✅     |
| API-ACTIVITY-LIST-021                   | A viewer's activity list holds exactly the entries of tables and rows the records API lets her read, and an entry she opens from it keeps only the fields she may read                                                                         | ✅     |
| API-ACTIVITY-LIST-022                   | A member who started an agent run sees the decision an admin made on it, the approver named by id and name without her email                                                                                                                   | ✅     |
| API-ACTIVITY-LIST-023                   | An admin reads every agent approval decision entry, with the approver who decided                                                                                                                                                              | ✅     |
| API-ACTIVITY-LIST-024                   | A member who decides an agent approval request sees her own decision                                                                                                                                                                           | ✅     |
| API-ACTIVITY-LIST-025                   | A member who neither started nor decided an agent run sees none of its decision entries                                                                                                                                                        | ✅     |
| API-ACTIVITY-LIST-026                   | An agent-action entry is listed only when its reader may read its table and row through the records API, and keeps only the fields she may read                                                                                                | ✅     |
| API-ACTIVITY-LIST-027                   | An admin reads every agent approval decision, whoever started or decided the run, with the email of whoever decided                                                                                                                            | ✅     |
| API-ACTIVITY-LIST-028                   | A non-admin never reads another actor's email among the activity entries                                                                                                                                                                       | ✅     |
| API-ACTIVITY-LIST-REGRESSION-3          | Viewers, agent approval decisions and agent actions follow the same audience rule                                                                                                                                                              | ✅     |
| API-ACTIVITY-LIST-REGRESSION-4          | Who decided an agent run keeps sight of it, an admin reads every decision, and no other email reaches a non-admin                                                                                                                              | ✅     |
| API-ACTIVITY-LIST-029                   | On SQLite, a member lists the activity of a row a boolean row-level rule admits, as the records API lists the row, including an agent action on it                                                                                             | ✅     |
| API-ACTIVITY-LIST-REGRESSION-5          | On SQLite, a member lists the activity of the pinned notices she reads                                                                                                                                                                         | ✅     |
| API-ACTIVITY-LIST-030                   | The app's top role reads every actor's email in the activity list and filters it by any account, as an admin does                                                                                                                              | ✅     |
| API-ACTIVITY-LIST-031                   | On a table whose field rules leave a reader's role no field to read, a reader the records list admits to no row lists and counts none of its entries, and filtering the list on that table answers as filtering on a table that does not exist | ✅     |
| API-ACTIVITY-LIST-032                   | A reader the records list admits only to the rows a grant opens lists and counts the entries of exactly those rows                                                                                                                             | ✅     |
| API-ACTIVITY-LIST-033                   | A reader the records list admits to a row through a grant reads, in each activity entry of that row she opens, exactly the fields her list returns for it                                                                                      | ✅     |
| API-ACTIVITY-LIST-034                   | On a table keyed on several columns, whose entries name no single record, a reader a row-level rule holds lists and counts none of its entries, though her records list returns its rows, while a reader no rule holds lists them all          | ✅     |
| API-ACTIVITY-LIST-REGRESSION-6          | The app's top role reads the activity list as an admin does                                                                                                                                                                                    | ✅     |

### The list shows a reader only what the records API shows her (`-020`) — SECURITY

The rule: **the list carries an entry only when its reader may read that record through the records API** — the table's `read`, its row-level rule — **and names another actor by id and name, never by email**, as the comment and record-history surfaces do. Another user's email reaches admin surfaces only.

### Viewers, agent approval decisions and agent actions (`-021` to `-028`) — SECURITY

The `entries` the list carries beside its activities are agent approval decisions and the actions an agent ran.

The rule: **the same gate as the records API, for every role, viewer included** — a viewer lists exactly the entries she may read, and an entry she opens keeps only her readable fields. Among `entries`:

- **An agent approval decision** is shown to every admin-equivalent role, every one (`-023`, `-027`). A non-admin sees the decisions she made herself as their actor (`-024`) and the decisions on the runs she started (`-022`), both judged by her account id — never by role, never by email — and nothing of any other run (`-025`). There is no option to name an approver on an agent request.
- **An agent action** (a record an agent created or changed) follows the records gate of its target table and row, and keeps only the fields its reader may read, as every other entry of the list does (`-026`).
- **Another user's email** never reaches a non-admin: an actor is named by id, name and image (`-028`).

### The list admits the rows the records list admits (`-031`, `-032`)

On a table whose field rules, scope or write-only fields decide what a reader receives, a reader whose own role reads no field of the table is admitted by the records list only to the rows a grant opens to her under a role that reads one, and to none without such a grant. An activity entry is its row's values at a moment, so the list shows and counts the entries of exactly those rows: none of the table for a reader admitted to no row — filtering on that table then answers as filtering on a table that does not exist — and only the granted rows' entries for a reader holding grants.

### Implementation References

- **Schema**: `src/presentation/api/tables/activity-feed-routes.ts`

---

## US-ACTIVITY-ACTIVITY-LOGGING-002: Get Activity Details

**As a** business admin,
**I want to** retrieve details of a specific activity log entry,
**so that** I can view the full context of an action.

### API Request

```
GET /api/activity/act_123
```

### Response

```json
{
  "id": "act_123",
  "action": "update",
  "table": "orders",
  "recordId": 456,
  "changes": {
    "status": { "from": "pending", "to": "approved" },
    "amount": { "from": 100.0, "to": 150.0 }
  },
  "user": { "id": 1, "name": "Alice", "email": "alice@example.com" },
  "timestamp": "2025-01-15T10:30:00Z",
  "metadata": {
    "ipAddress": "192.168.1.1",
    "userAgent": "Mozilla/5.0..."
  }
}
```

### Acceptance Criteria

| Spec ID                           | Criterion                                                                                                                                                                                           | Status |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-ACTIVITY-DETAILS-001          | Returns 200 OK with activity details                                                                                                                                                                | ✅     |
| API-ACTIVITY-DETAILS-002          | Returns 401 when user is not authenticated                                                                                                                                                          | ✅     |
| API-ACTIVITY-DETAILS-003          | Returns 404 when activity does not exist                                                                                                                                                            | ✅     |
| API-ACTIVITY-DETAILS-004          | Includes user metadata in activity details                                                                                                                                                          | ✅     |
| API-ACTIVITY-DETAILS-005          | Returns activity with null changes for delete action                                                                                                                                                | ✅     |
| API-ACTIVITY-DETAILS-006          | Returns 400 when activityId is invalid format                                                                                                                                                       | ✅     |
| API-ACTIVITY-DETAILS-007          | Returns 401 Unauthorized when auth is not configured                                                                                                                                                | ✅     |
| API-ACTIVITY-DETAILS-REGRESSION   | User retrieves specific activity with metadata                                                                                                                                                      | ✅     |
| API-ACTIVITY-DETAILS-008          | A member or a viewer gets the same 404 for an entry of a table or row she may not read as for an entry that does not exist                                                                          | ✅     |
| API-ACTIVITY-DETAILS-009          | An entry a member may read shows its before and after values without the fields she may not read, and names another actor without her email                                                         | ✅     |
| API-ACTIVITY-DETAILS-REGRESSION-2 | One activity entry is gated and masked as the records API would                                                                                                                                     | ✅     |
| API-ACTIVITY-DETAILS-010          | On SQLite, a member opens the activity entry of a row a boolean row-level rule admits, as the records API opens the row                                                                             | ✅     |
| API-ACTIVITY-DETAILS-011          | On a table whose field rules leave a reader's role no field to read, a reader the records list admits to no row gets, for an entry of a row of it, the same 404 as for an entry that does not exist | ✅     |
| API-ACTIVITY-DETAILS-012          | A reader the records list admits only to the rows a grant opens opens the entry of a granted row, and gets the 404 of an entry that does not exist for the entry of any other row                   | ✅     |
| API-ACTIVITY-DETAILS-013          | Opening one activity entry reads the reader's row grants once, shared by the admission check and the projection of the entry's changes, which show what those grants allow                          | ✅     |
| API-ACTIVITY-DETAILS-REGRESSION-3 | On SQLite, a member opens the activity entry of a pinned notice she reads                                                                                                                           | ✅     |

### One entry shows a reader only what the records API shows her (`-008`, `-009`) — SECURITY

The rule: **an entry answers its reader as the record it describes does** — a table or row she may not read answers exactly as an entry that does not exist, and the before and after values keep only the fields she may read — **and another actor is named without her email**.

### Implementation References

- **Schema**: `src/presentation/api/tables/activity-feed-routes.ts`

---

## US-ACTIVITY-ACTIVITY-LOGGING-003: Activity API Rate Limiting

**As a** business admin,
**I want to** have rate limiting on activity API endpoints,
**so that** the system is protected from abuse and excessive API calls.

### Configuration

```yaml
api:
  rateLimit:
    activity:
      list:
        requests: 100
        window: 60 # seconds
      detail:
        requests: 200
        window: 60 # seconds
```

### Acceptance Criteria

| Spec ID                      | Criterion                                               | Status |
| ---------------------------- | ------------------------------------------------------- | ------ |
| API-ACTIVITY-RATE-001        | Returns 429 after exceeding list activity rate limit    | ✅     |
| API-ACTIVITY-RATE-002        | Returns 429 after exceeding activity detail rate limit  | ✅     |
| API-ACTIVITY-RATE-003        | Resets activity rate limit after window expires         | ✅     |
| API-ACTIVITY-RATE-004        | Includes Retry-After header in 429 response             | ✅     |
| API-ACTIVITY-RATE-005        | Rate limits by IP address, not by authenticated user    | ✅     |
| API-ACTIVITY-RATE-006        | Applies rate limit to filtered activity queries equally | ✅     |
| API-ACTIVITY-RATE-REGRESSION | Rate limiting protects activity API endpoints           | ✅     |

### Implementation References

---

## US-ACTIVITY-ACTIVITY-LOGGING-004: Changed-Field Activity Entries

**As a** business admin,
**I want to** see, for every record of every table, who changed which field from what to what, for the past year,
**so that** I can answer any question about a record's past without the log costing more than the data.

Every record write leaves an entry, on every table: there is no option to turn a table's trail off. An update stores the fields whose value changed, before and after, and nothing else; an update that changes no value writes no entry. A creation, a deletion, a restore from the trash and a permanent deletion name the action, the person, the time and the record, and copy no value: the record itself is the state at creation, and the trash keeps a deleted row where a restore reads it. A record's earlier version is rebuilt backwards from the record as it stands, undoing each later change, so the versions of the past year stay restorable whatever was swept before them. The engine's own stamps (created, updated and deleted times and authors) are never compared or stored: the entry's time and person say the same. A record deleted for good takes its values out of the log as well: its earlier entries keep the action, the person, the time and the record, and lose the fields they held. The same holds for the records deleted with it, at every level: a shipment removed with its client, and the legs removed with that shipment. A record that outlives it, such as an invoice whose link is cleared, keeps its trail whole. A table renamed under the id its author wrote keeps its records' entries, and a table dropped for good takes the values of its records' entries with it. The details of a table follow the same rule: a history lists the details the app has, a detail that changed name keeps its history under the new one, a detail removed takes its values with it, and a detail added starts with no history of its own. An update and its entry are written together: an update whose entry cannot be written is not saved, so no change ever lands without its trace.

### Acceptance Criteria

| Spec ID                                | Criterion                                                                                                                                                                                                                                            | Status |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-ACTIVITY-CHANGED-FIELDS-001        | Changing one field of a twenty-field record leaves an entry holding that field alone, before and after                                                                                                                                               | ✅     |
| API-ACTIVITY-CHANGED-FIELDS-002        | Creating a record leaves an entry naming the action, the person, the time and the record, with no field values                                                                                                                                       | ✅     |
| API-ACTIVITY-CHANGED-FIELDS-003        | Saving a record without changing any value writes no entry                                                                                                                                                                                           | ✅     |
| API-ACTIVITY-CHANGED-FIELDS-004        | A record changed twice lists three versions, and restoring the first gives the record as it was created                                                                                                                                              | ✅     |
| API-ACTIVITY-CHANGED-FIELDS-005        | Versions are rebuilt across entries written before the upgrade, which hold whole rows, and entries written after it                                                                                                                                  | ✅     |
| API-ACTIVITY-CHANGED-FIELDS-006        | A change to a write-only field is named in its entry without either value                                                                                                                                                                            | ✅     |
| API-ACTIVITY-CHANGED-FIELDS-007        | A config that turns a table activity log off is refused, naming the changed-field entries that replace it                                                                                                                                            | ✅     |
| API-ACTIVITY-CHANGED-FIELDS-008        | Rows a machine writes in batches are logged like those of any other table                                                                                                                                                                            | ✅     |
| API-ACTIVITY-CHANGED-FIELDS-009        | A delete, a restore from the trash and a permanent delete leave entries with no field values                                                                                                                                                         | ✅     |
| API-ACTIVITY-CHANGED-FIELDS-010        | Entries older than one year are swept, and a version a kept entry left still restores whole                                                                                                                                                          | ✅     |
| API-ACTIVITY-CHANGED-FIELDS-011        | Erasing an account deletes its entries, and the entries of others no longer name the person                                                                                                                                                          | ✅     |
| API-ACTIVITY-CHANGED-FIELDS-012        | Deleting a record for good removes the values its earlier entries hold and keeps who did what and when, while a record sent to the trash keeps its trail                                                                                             | ✅     |
| API-ACTIVITY-CHANGED-FIELDS-013        | Deleting a record for good also removes the values held by the entries of the records the database deletes with it, at every level, while a record that outlives it keeps its trail                                                                  | ✅     |
| API-ACTIVITY-CHANGED-FIELDS-014        | A table renamed under the id its author wrote keeps the entries of its records, and deleting one of them for good then removes the values those entries hold                                                                                         | ✅     |
| API-ACTIVITY-CHANGED-FIELDS-015        | A record deleted for good while an update of it is still being written keeps no value in any of its entries, the update's included, whichever of the two finishes first                                                                              | ✅     |
| API-ACTIVITY-CHANGED-FIELDS-016        | A record deleted for good while a batch update of it is still being written keeps no value in any of its entries, the update's included, whichever of the two finishes first                                                                         | ✅     |
| API-ACTIVITY-CHANGED-FIELDS-017        | A record deleted for good while an upsert that updates it is still being written keeps no value in any of its entries, the upsert's included, whichever of the two finishes first                                                                    | ✅     |
| API-ACTIVITY-CHANGED-FIELDS-018        | The history of a record lists the details the app has: an entry naming another detail says who changed the record and when, without it, for a signed-in member and for the admin, and so do one entry of the feed and the answer to naming a version | ✅     |
| API-ACTIVITY-CHANGED-FIELDS-019        | A detail removed from the app takes its values out of the entries that held them when the app starts without it, and the entries stay with who, when and the other details, on both databases                                                        | ✅     |
| API-ACTIVITY-CHANGED-FIELDS-020        | A detail that changed name under its number keeps its history: the entries written before name it by its new name, and restoring a version gives back its earlier value, on both databases                                                           | ✅     |
| API-ACTIVITY-CHANGED-FIELDS-021        | A detail added to the app starts with no history of its own, even when an older entry holds a value under its name, on both databases                                                                                                                | ✅     |
| API-ACTIVITY-CHANGED-FIELDS-022        | Starting an app keeps every value its entries hold for the details it still has, with no record of the files last applied, and for a detail removed and added back under its name between two starts                                                 | ✅     |
| API-ACTIVITY-CHANGED-FIELDS-023        | When a table changes name and another detail takes the place of one of its own in the same start, that detail begins with no history, restoring a version writes nothing in it, and the others keep their history, on both databases                 | ✅     |
| API-ACTIVITY-CHANGED-FIELDS-024        | When a worked-out detail takes the place of a stored one of the same name, or the reverse, it begins with no history, and the other details keep theirs, on both databases                                                                           | ✅     |
| API-ACTIVITY-CHANGED-FIELDS-025        | A detail that changes name under its number and, in the same change, stops being written by people to be worked out, or the reverse, begins with no history, and the other details keep theirs, on both databases                                    | ✅     |
| API-ACTIVITY-CHANGED-FIELDS-REGRESSION | A client register keeps a year of changed-field entries and rebuilds every version from them                                                                                                                                                         | ✅     |

### Implementation References

- **Decision**: DEC-1622 and its amendment A1, DEC-1688 and its amendments A1 and A2 (a record deleted for good, the records deleted with it, a table renamed or dropped), DEC-2193 (the details of the app: removed, renamed, added) in `docs/user-stories/decisions.md`
- **Writer**: `src/infrastructure/database/table-queries/query-helpers/activity-log-helpers.ts`
- **Version rebuild**: `src/domain/models/app/tables/record-version-service.ts`
- **Sweep**: `src/infrastructure/database/activity-log-retention.ts`

---

## Regression Tests

| Spec ID                                  | Workflow                                                | Status |
| ---------------------------------------- | ------------------------------------------------------- | ------ |
| `API-ACTIVITY-LIST-REGRESSION`           | User retrieves and filters activity logs                | ⏳     |
| `API-ACTIVITY-DETAILS-REGRESSION`        | User retrieves specific activity with metadata          | ⏳     |
| `API-ACTIVITY-RATE-REGRESSION`           | Rate limiting protects activity API endpoints           | ⏳     |
| `API-ACTIVITY-CHANGED-FIELDS-REGRESSION` | A client register keeps a year of changed-field entries | ⏳     |

---

## Coverage Summary

| User Story          | Title                          | Spec Count            | Status   |
| ------------------- | ------------------------------ | --------------------- | -------- |
| US-API-ACTIVITY-001 | List Activity Logs             | 19                    | Complete |
| US-API-ACTIVITY-002 | Get Activity Details           | 7                     | Complete |
| US-API-ACTIVITY-003 | Activity API Rate Limit        | 6                     | Complete |
| US-API-ACTIVITY-004 | Changed-Field Activity Entries | 25                    | Complete |
| **Total**           |                                | **57 + 4 regression** |          |
