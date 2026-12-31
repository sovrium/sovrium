# Table Retention

> **Feature Area**: Tables — Retention
> **Schema**: `src/domain/models/app/tables/retention.ts`
> **Internal trigger (tests only)**: `POST /api/internal/tables/retention-due`

---

## US-TABLES-TABLE-RETENTION: Delete Rows Past a Retention Window

**As a** developer,
**I want to** declare how many days the rows of a table are kept,
**so that** tables that only ever grow — event logs, check results, audit trails, imported feeds — stay bounded without a script or a manual purge.

### Why the neighbouring mechanisms do not bound a table

| Existing mechanism                                            | Why it does not bound a table                                                                                                                                                    |
| ------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `record` / `batchDelete` automation action                    | Soft-deletes (the rows stay in the table with `deleted_at` set), and one call stops at 10 000 rows. A cron automation calling it every day only moves the growth into the trash. |
| `DELETE /api/tables/:id/records/:id?permanent=true`           | Hard-deletes, but one record per call, for an admin over REST. Nothing calls it on a schedule.                                                                                   |
| Activity-log retention (`register-activity-log-retention.ts`) | Hard-deletes on a window, but for `system.activity_logs` only, with a fixed one-year window.                                                                                     |

The capability is **a scheduled, hard, batched delete on a window the table declares**. It is app intent — which data the app keeps, for how long — so it lives in the schema on the table, next to `import` and `comments`, not in an environment variable.

### Comparable products

| Product                         | How it bounds history                                                                                                                                  |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **n8n**                         | `EXECUTIONS_DATA_MAX_AGE` (hours, default 14 days) and a count cap; executions still running or waiting are never pruned; SQLite space needs a VACUUM. |
| **Directus**                    | `ACTIVITY_RETENTION`, `REVISIONS_RETENTION`, `FLOW_LOGS_RETENTION` (default 90 days) for its own system tables, on a daily cron, 500 rows per query.   |
| **Airtable / Baserow / NocoDB** | No per-table retention: users delete by script or by automation.                                                                                       |

The Sovrium sweep deletes in bounded batches, so a large first backlog cannot time out. A user table declares its own window, because in Sovrium the user tables are where an app's logs live.

### Configuration

```yaml
tables:
  - id: 1
    name: events
    fields:
      - { id: 1, name: message, type: long-text }
      - { id: 2, name: received_at, type: datetime }
    retention:
      field: received_at
      days: 30
  - id: 2
    name: uptime_checks
    fields:
      - { id: 1, name: status, type: single-line-text }
    retention:
      days: 7 # no field: the row's creation time
```

### Behaviour

- **What goes.** Once a day the sweep deletes every row whose `field` is earlier than the start of the operator-timezone day `days` days before today (the activity-log rule, with `days` in place of one year). A row whose `field` is empty is kept. Trashed rows past the window go too: the window counts from `field`, whatever the row's trash state. Trashed rows inside the window stay in the trash and can still be restored.
- **Which field.** `field` names a `date`, `datetime`, `created-at` or `updated-at` field of the table, or the table's own `created_at` / `updated_at`. Left out, it is `created_at`, the time the row was created.
- **Hard, batched, quiet.** The delete is physical (standing rule S5). It runs in batches of bounded size until nothing past the window is left, so one sweep empties any backlog without one giant statement. It fires no record automation, no table webhook and writes no activity-log entry per row: one log line per table names how many rows it deleted. A row another table still points at through a relationship whose `onDelete` is `restrict` is kept, and the log line says how many were kept that way.
- **Open pages hear it.** A page open on the table is told of each committed batch like any other delete: one row removal per row for a batch of up to 100 rows, one notice to read the table again for a larger batch. Neither carries the removed row's content.
- **When.** Daily at 03:30 in the operator timezone (`SOVRIUM_TIMEZONE`, UTC when unset) — after the account purge (03:00) and the activity-log sweep (03:15). A second sweep the same day finds nothing to delete. There is no public route that runs it on demand: `POST /api/internal/tables/retention-due` exists for tests, gated by the internal scheduler token like its siblings, and answers `404` without it.
- **Refusals.** The config is refused when `field` names no field of the table, names a field of another kind, or when `days` is not a whole number from 1 to 36500.

### A busy table in the activity log

Every record write also writes an activity-log entry, so a busy table grows the log too. Every table is logged, and an entry holds only what changed: a creation, a deletion and a restore copy no value, and an update holds the fields whose value moved. A busy ingest table costs its log the size of its changes, and keeps its audit trail (see [Activity Logging](../../as-business-admin/activity-monitoring/activity-logging.md), story 004).

### Acceptance Criteria

| Spec ID                         | Criterion                                                                                                                                                                                                  | Status |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-RETENTION-001        | A sweep hard-deletes the rows whose datetime field is older than the window, keeps the younger rows and the rows with no value, and leaves a table without `retention` untouched, on SQLite and PostgreSQL | ✅     |
| APP-TABLES-RETENTION-002        | A table that names no `field` keeps its rows by their creation time, on SQLite and PostgreSQL                                                                                                              | ✅     |
| APP-TABLES-RETENTION-003        | A `date` field keeps a row dated on the window's first day and deletes one dated the day before, on SQLite and PostgreSQL                                                                                  | ✅     |
| APP-TABLES-RETENTION-004        | A trashed row past the window is deleted, while a trashed row inside the window stays in the trash and can be restored                                                                                     | ✅     |
| APP-TABLES-RETENTION-005        | One sweep deletes a backlog larger than a batch in full, and a second sweep deletes nothing, on SQLite and PostgreSQL                                                                                      | ✅     |
| APP-TABLES-RETENTION-006        | The rows a sweep deletes start no record automation                                                                                                                                                        | ✅     |
| APP-TABLES-RETENTION-007        | A row another table still points at through a `restrict` relationship is kept, and every other expired row is deleted                                                                                      | ✅     |
| APP-TABLES-RETENTION-008        | The config is refused when `retention.field` names no field of the table                                                                                                                                   | ✅     |
| APP-TABLES-RETENTION-009        | The config is refused when `retention.field` names a field that is not a date, a datetime or a creation or update time                                                                                     | ✅     |
| APP-TABLES-RETENTION-010        | The config is refused when `retention.days` is zero, negative or not a whole number                                                                                                                        | ✅     |
| APP-TABLES-RETENTION-011        | The on-demand sweep answers `404` and deletes nothing without the internal scheduler token                                                                                                                 | ✅     |
| APP-TABLES-RETENTION-012        | Writes to a table with a retention window are logged like any other table, each entry holding only what changed                                                                                            | ✅     |
| APP-TABLES-RETENTION-013        | A page open on the table hears each row a small sweep removes as a delete carrying no content, and a batch of more than a hundred rows as one notice to read the table again                               | ✅     |
| APP-TABLES-RETENTION-REGRESSION | An operator's event log keeps thirty days of events through daily sweeps                                                                                                                                   | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/tables/retention.ts` (`TableRetentionSchema`), wired as `retention` in `src/domain/models/app/tables/table.ts`
- **Docs fragment**: `src/domain/models/app/tables/table-retention.docs.md`
- **Precedent**: `src/infrastructure/scheduling/register-activity-log-retention.ts` + `src/infrastructure/database/activity-log-retention.ts`
- **Internal trigger precedent**: `src/presentation/api/tables/webhook-outbox-routes.ts` (`isInternalSchedulerRequest`)
- **E2E Spec**: `specs/tables/table-retention.spec.ts`
- **Decision**: DEC-446 in `docs/user-stories/decisions.md`

---

## Coverage Summary

| User Story                | Title                               | Spec Count            | Status   |
| ------------------------- | ----------------------------------- | --------------------- | -------- |
| US-TABLES-TABLE-RETENTION | Delete Rows Past a Retention Window | 13                    | Complete |
| **Total**                 |                                     | **13 + 1 regression** |          |
