# Retention Sweeps on a Read-Only Database

> **Feature Area**: Infrastructure - Scheduled retention sweeps
> **Schema**: none — no config option changes; the behaviour is the engine's own scheduled deletes
> **Internal triggers (tests only)**: `POST /api/account/retention-due`, `POST /api/internal/automations/prune-runs`, `POST /api/internal/tables/retention-due`
> **E2E Specs**: `specs/infrastructure/retention-sweeps.spec.ts`
> **Status**: Implemented

---

## Overview

Five scheduled jobs delete rows on a timer: the activity-log retention sweep (03:15 in the operator timezone), the table `retention` sweep (03:30), the automation run-history sweep (03:45, when `SOVRIUM_AUTOMATION_RUN_RETENTION_DAYS` is set), the hourly form-draft sweep and the webhook outbox's seven-day purge. They are the engine's only mechanisms that free space on their own.

A managed PostgreSQL that runs out of disk is not stopped. The provider keeps it reachable and sets `default_transaction_read_only = on`, so every new transaction is read-only unless it says otherwise; the documented way out of that state is to free space from a transaction opened `READ WRITE`. A `DELETE` run in the server's default mode would be refused there (`cannot execute DELETE in a read-only transaction`, SQLSTATE `25006`), in exactly the state where freeing space matters most.

## Behavior

- **Every scheduled delete runs in a transaction that is explicitly `READ WRITE`.** On PostgreSQL the sweep opens its transaction with `SET TRANSACTION READ WRITE` before its first statement, which is the one write a server in read-only default mode allows. SQLite has no such mode; there the sweep's plain transaction is the same thing.
- **A sweep that ran logs one line, every time.** `Deleted N …` with the table and the window, even when N is zero, so the server log shows that the sweep ran and found nothing. The activity-log, run-history, table and form-draft sweeps say so at `info`.
- **A sweep that was refused logs what it knows and runs again next time.** The line names the table and the rows that were due when the executor could count them, carries the database's error, and says explicitly when the database refused the write as read-only despite the `READ WRITE` transaction — which a hot standby or a server in recovery does. A failed sweep never unarms its timer.

Only PostgreSQL has a read-only default mode, so the criteria run on PostgreSQL. The sweeps' own behaviour on both engines is covered by their own stories (`US-TABLES-TABLE-RETENTION`, `US-AUTOMATIONS-RUNS-API`, `US-ACCOUNT-ACCOUNT-DELETION`).

---

## US-INFRASTRUCTURE-RETENTION-SWEEPS: Retention sweeps free space when the database defaults to read-only

**As a** developer running Sovrium on a managed PostgreSQL,
**I want to** the scheduled retention sweeps to keep deleting when the database has switched every transaction to read-only for lack of disk, and to say in the log what they deleted or why they could not,
**so that** the engine frees its own space in the one state where that matters, and an operator reading the journal can tell a sweep that ran from one that was refused.

### Acceptance Criteria

| Spec ID                         | Criterion                                                                                                                                                                                        | Status |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-RETENTION-SWEEPS-001        | While the database defaults every transaction to read-only, the activity-log sweep deletes the rows past one year, keeps the others, and logs the count, zero included, each time it runs        | ✅     |
| APP-RETENTION-SWEEPS-002        | While the database defaults every transaction to read-only, the run-history sweep deletes the ended runs past `SOVRIUM_AUTOMATION_RUN_RETENTION_DAYS` and logs the count, zero included          | ✅     |
| APP-RETENTION-SWEEPS-003        | While the database defaults every transaction to read-only, a table's `retention` sweep deletes the rows past its window and logs the count per table, zero included                             | ✅     |
| APP-RETENTION-SWEEPS-REGRESSION | A database switched to read-only default mode still has its activity log, its run history and its retention tables swept, each sweep logging what it deleted, while an ordinary write is refused | ✅     |

Each criterion first proves the read-only mode is real — an ordinary record write through the API is refused once the database is switched — so a sweep that succeeds does so against a server that refuses writes, not against one the switch never reached.

### Implementation References

- **The transaction and the log words**: `src/infrastructure/database/read-write-sweep.ts` (`inReadWriteTransaction`, `describeSweepFailure`, `RetentionSweepFailure`)
- **Executors**: `src/infrastructure/database/activity-log-retention.ts`, `src/infrastructure/database/automation-run-retention.ts`, `src/infrastructure/database/table-retention.ts`, `src/infrastructure/database/repositories/forms/form-submission-access-repository-live.ts`, `src/infrastructure/webhooks/webhook-outbox-queries.ts`
- **Schedulers**: `src/infrastructure/scheduling/register-activity-log-retention.ts`, `register-automation-run-retention.ts`, `register-table-retention.ts`, `register-form-draft-expiry.ts`
- **E2E Spec**: `specs/infrastructure/retention-sweeps.spec.ts`
