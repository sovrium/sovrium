# US-ADMIN-AUDIT-LOG-BOOT-RETENTION: The audit log survives a server restart

> **Feature Area**: Admin Dashboard API — Audit Log
> **Schemas**:
>
> - Table — `src/infrastructure/database/drizzle/schema/audit-log.ts` (`audit_log`, PG) and `.../schema-sqlite/audit-log.ts` (SQLite)
> - Store — `src/infrastructure/audit-log/drizzle-store.ts`
>
> **Implementation**: `src/presentation/api/compose-api-routes.ts`
> **E2E Specs**: `specs/admin/audit-log/boot-retention.spec.ts`
> **Status**: `[x]` Complete

---

## Overview

The `audit_log` table is Sovrium's canonical event store: who did what, to
which resource, through which transport, and whether it succeeded. Everything
downstream reads it: the activity feed, the compliance story, an investigation
after an incident.

It is a durable record. A restart, for a deploy, a config change or a crash,
removes nothing from it. That includes `account.deletion.purged`, the
accountability record of an erasure (GDPR **Art. 5(2)**), which outlives the
person it concerns.

The E2E harness restarts the server between specs on one database and needs an
empty log each time. That reset belongs to the harness and never runs in
production.

---

## US-ADMIN-AUDIT-LOG-BOOT-RETENTION: The audit log survives a server restart

**As a** business administrator operating a self-hosted Sovrium instance,
**I want to** keep every audit-log entry across restarts, deploys and crashes,
**so that** I can investigate an incident after the fact and demonstrate to a
regulator that a right-to-erasure request was honoured.

### Acceptance Criteria

| Spec ID                              | Criterion                                                                                                          | Status |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------ | ------ |
| ADMIN-AUDIT-LOG-RETENTION-001        | A GDPR `account.deletion.purged` record written before a restart is still present afterwards, with the same row id | ✅     |
| ADMIN-AUDIT-LOG-RETENTION-002        | An audit entry emitted by a real operator action survives a restart, and the entry count is unchanged              | ✅     |
| ADMIN-AUDIT-LOG-RETENTION-REGRESSION | An operator restarts the server and keeps a complete audit trail, both historical and freshly emitted records      | ✅     |

### Implementation Notes

- Every assertion reads the `audit_log` **table** through `executeQuery`, never
  `GET /api/admin/audit-log`: an API-only assertion could not tell "the rows are
  gone" from "the reader is filtering them".
- Each test asserts the row is present **before** the restart as well as after.
  That pre-restart assertion is the positive control: without it the spec would
  pass trivially against a build that never wrote the row at all.
- The restart is observed inside a single spec via the two-boot harness —
  `startServerWithSchema` memoises the database on `testInfo`, so a second call
  reboots against the same data (precedent:
  `specs/migrations/upgrade-path-idempotency.spec.ts`).
- Not dialect-parameterised: retention does not depend on the database engine.

### Implementation References

- **Harness reset**: `src/presentation/api/compose-api-routes.ts`, `src/infrastructure/audit-log/drizzle-store.ts`
- **GDPR purge writer**: `src/infrastructure/database/account-purge.ts:496`
- **Retention contract**: `src/infrastructure/database/drizzle/schema/audit-log.ts:44-48` (`API-ACCOUNT-DELETE-010`)
- **Checklist**: `docs/architecture/patterns/pre-launch-security-checklist.md`

---

## Regression Tests

| Spec ID                                | Workflow                                                                         | Status |
| -------------------------------------- | -------------------------------------------------------------------------------- | ------ |
| `ADMIN-AUDIT-LOG-RETENTION-REGRESSION` | Operator action + GDPR purge record both survive a restart with counts unchanged | ✅     |

---

## Coverage Summary

| User Story                        | Title                                   | Spec Count              | Status  |
| --------------------------------- | --------------------------------------- | ----------------------- | ------- |
| US-ADMIN-AUDIT-LOG-BOOT-RETENTION | The audit log survives a server restart | 2 @spec + 1 @regression | Covered |
| **Total**                         |                                         | **3 tests**             |         |
