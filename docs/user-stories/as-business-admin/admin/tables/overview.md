# US-ADMIN-TABLES-OVERVIEW: Per-table row counts, soft-delete counts, and last-write timestamps

> **Feature Area**: Admin Dashboard API — Tables Reflection & Overview
> **Schemas**:
>
> - API — `src/domain/models/api/admin/tables/overview.ts`
> - API shared (period preset) — `src/domain/models/api/admin/envelope/period-preset.ts` (`periodPresetSchema`, `seriesIntervalSchema`)
> - API shared (audit emit) — `src/domain/models/api/admin/audit-log/action-catalog.ts` (`table.overview.queried`)
> - Domain reference — `src/domain/models/app/tables/table.ts` (table-level metadata that informs the per-table breakdown)
>
> **API Routes**:
>
> - `GET /api/admin/tables/overview`
>
> **E2E Specs**: `specs/admin/tables/overview.spec.ts`
> **Status**: `[x]` Complete

---

## Overview

`GET /api/admin/tables/overview` covers the **tables domain** — the single largest Sovrium subsurface by row volume. The overview returns three things in one payload:

1. **Totals** — count of tables, total rows across every table, total soft-deleted rows, total writes within the requested period.
2. **Per-table breakdown** — for each table the operator manages, its current `rowCount`, `softDeletedCount`, `lastWriteAt` (nullable when the table has never been written to), and `writesInPeriod`.
3. **Time series** — a bucketed write-volume series whose `interval` (`'1h'` for `24h`, `'1d'` for `7d`/`30d`) is auto-derived from the `?period=` query and whose `points[]` align to UTC bucket starts.

The shape mirrors the automations and users overviews (see decisions D1, D5, CC-2 below). Three overview endpoints with the same outer contract — `{ totals, by_*, series }` — is deliberate symmetry: an operator who has internalized the automations dashboard can read the tables and users dashboards with zero new ergonomic load.

### Why a per-table breakdown is the right shape

The endpoint ([ADR-012](../../../../architecture/decisions/012-admin-dashboard-read-api.md)) answers three operator questions in one response:

1. **"Which tables are growing?"** — `by_table[].rowCount` answers it without a `count(*)` per table at the SQL prompt.
2. **"Which tables have soft-deleted rows that should be force-deleted or restored?"** — `by_table[].softDeletedCount` surfaces the cleanup backlog at-a-glance.
3. **"When was each table last written to?"** — `by_table[].lastWriteAt` distinguishes a hot table from a cold archive.

The operator's mental model is "tables, by table", not "tables filtered by deletion state", and a flat array of tables with their stats matches the way operators speak about the system.

### Why this is one endpoint, not several

The operator question "give me the tables dashboard" is one network call's worth of reflection, not three.

The endpoint deliberately does **not** include per-record drill-down, which is the CRUD surface at `/api/tables/{slug}/records`; the overview links the operator out to it via the `name` field. It does not write: a hard delete is the admin-only `?permanent=true` of the records API.

### Vision alignment (docs/vision/VISION.md)

A configuration-driven, self-hosted application platform must let its operators answer "what's the state of my tables?" without writing SQL. Sovrium's tables domain is the system's largest write surface (records, soft-deletes, restores, batch ops); this endpoint serves an operator debugging a runaway table, or proving to a stakeholder that an archive is dormant.

---

## US-ADMIN-TABLES-OVERVIEW: Read per-table row counts, soft-delete counts, last-write timestamps, and write series

> **Three personas** — same endpoint, three role contexts. RBAC tiers are set by ADR-012; the operator and auditor tiers read the identical response shape.

**As a** Sovrium admin, **I want to** read a per-table breakdown of `rowCount`, `softDeletedCount`, `lastWriteAt`, and `writesInPeriod`, plus the corresponding totals and a bucketed write series, **so that** I can answer "which tables are growing, which have backlog soft-deletes, and which are dormant" in one network call without writing SQL.

**As a** Sovrium operator, **I want to** read the same per-table breakdown filtered by a period preset (`24h` | `7d` | `30d`), **so that** I can populate the dashboard's tables widget and triage capacity / cleanup work for a specific time window.

**As a** Sovrium auditor, **I want to** read the same per-table breakdown in the same shape my admins see, **so that** my SOC2 / GDPR review documentation reflects the exact tables surface and write volumes that produced any audit-log entries I am reviewing.

### API Contract

| Endpoint                     | Method | Auth             | Notes                                                                                                                                                                                                                                                                                                                                                                                          |
| ---------------------------- | ------ | ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/api/admin/tables/overview` | GET    | admin / operator | Returns the canonical `TablesOverviewResponse` shape. Anti-enumeration 404 for any non-admin tier and for unauthenticated callers. Query parameter `?period=24h\|7d\|30d` (default `24h`). The response `series.interval` is auto-derived (`1h` for `24h`, `1d` for `7d`/`30d`). Emits one `table.overview.queried` audit-log entry per successful call (severity: `info`, result: `success`). |

The endpoint runs on both engines.

### Query parameters

| Param    | Type                     | Default | Notes                                                                                                                                                         |
| -------- | ------------------------ | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `period` | `'24h' \| '7d' \| '30d'` | `'24h'` | Reuses `periodPresetSchema` from `envelope/period-preset.ts` (D1). The series interval is derived deterministically: `1h` for `24h`, `1d` for `7d` and `30d`. |

### Response shape (canonical — see `src/domain/models/api/admin/tables/overview.ts`)

```jsonc
{
  "totals": {
    "tables": 12,
    "total_rows": 84321,
    "soft_deleted_rows": 47,
    "writes_in_period": 5219,
  },
  "by_table": [
    {
      "name": "contacts",
      "rowCount": 12453,
      "softDeletedCount": 12,
      "lastWriteAt": "2026-05-09T09:14:32.000Z",
      "writesInPeriod": 318,
    },
    {
      "name": "deals",
      "rowCount": 6029,
      "softDeletedCount": 0,
      "lastWriteAt": "2026-05-09T09:18:11.000Z",
      "writesInPeriod": 142,
    },
    {
      "name": "archive_2024",
      "rowCount": 65839,
      "softDeletedCount": 35,
      "lastWriteAt": null,
      "writesInPeriod": 0,
    },
  ],
  "series": {
    "interval": "1h",
    "points": [
      { "timestamp": "2026-05-09T00:00:00.000Z", "writes": 198 },
      { "timestamp": "2026-05-09T01:00:00.000Z", "writes": 211 },
      // ... 24 buckets total for period=24h
    ],
  },
}
```

| Field                         | Type                   | Constraint                                                                                                                                                                                                                                                                                |
| ----------------------------- | ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `totals.tables`               | `number` (int, ≥ 0)    | Count of tables visible to the current admin tier. Always equals `by_table.length`.                                                                                                                                                                                                       |
| `totals.total_rows`           | `number` (int, ≥ 0)    | Sum of `by_table[].rowCount` across all tables. Excludes soft-deleted rows.                                                                                                                                                                                                               |
| `totals.soft_deleted_rows`    | `number` (int, ≥ 0)    | Sum of `by_table[].softDeletedCount` across all tables. Surfaces the operator's cleanup backlog.                                                                                                                                                                                          |
| `totals.writes_in_period`     | `number` (int, ≥ 0)    | Sum of `by_table[].writesInPeriod`. Equals the total of `series.points[].writes`.                                                                                                                                                                                                         |
| `by_table[].name`             | string (slug)          | Table slug as it appears in `tables[].name`. Sorted alphabetically by name (stable ordering for dashboard rendering). Empty array when no tables are configured.                                                                                                                          |
| `by_table[].rowCount`         | `number` (int, ≥ 0)    | Live row count, soft-deleted rows excluded.                                                                                                                                                                                                                                               |
| `by_table[].softDeletedCount` | `number` (int, ≥ 0)    | Count of rows where `deleted_at IS NOT NULL`. Cleared by force-delete or restore.                                                                                                                                                                                                         |
| `by_table[].lastWriteAt`      | ISO 8601 UTC \| `null` | Timestamp of the most recent `record.created/updated/deleted/restored` audit-log emit for this table. **Nullable** — `null` when the table has never been written to (newly-created table or freshly-imported empty table). Otherwise a parseable ISO 8601 datetime string ending in `Z`. |
| `by_table[].writesInPeriod`   | `number` (int, ≥ 0)    | Count of write-class audit emits (`record.created/updated/deleted/restored/batch_*`) for this table within the requested period.                                                                                                                                                          |
| `series.interval`             | `'1h' \| '1d'`         | Reuses `seriesIntervalSchema` from `envelope/period-preset.ts`. Derived from `period`: `1h` for `24h`; `1d` for `7d` and `30d`.                                                                                                                                                           |
| `series.points[].timestamp`   | ISO 8601 UTC           | Bucket-start timestamp aligned to the interval (e.g. `T00:00:00.000Z` for daily buckets, `T**:00:00.000Z` for hourly buckets).                                                                                                                                                            |
| `series.points[].writes`      | `number` (int, ≥ 0)    | Count of write-class audit emits across all tables in this bucket.                                                                                                                                                                                                                        |

### Acceptance Criteria

| Spec ID                          | Criterion                                                                                                                                                                                                                                                                                               | Status |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| ADMIN-TABLES-OVERVIEW-001        | `admin` role receives 200 with the full canonical shape                                                                                                                                                                                                                                                 | ✅     |
| ADMIN-TABLES-OVERVIEW-002        | `operator` role receives 200 with the same canonical shape                                                                                                                                                                                                                                              | ✅     |
| ADMIN-TABLES-OVERVIEW-004        | Unauthenticated caller receives 404 (anti-enumeration); `member` role also receives 404                                                                                                                                                                                                                 | ✅     |
| ADMIN-TABLES-OVERVIEW-005        | Default request (`?period=24h` or omitted) returns `series.interval === '1h'` and `series.points.length === 24` (one point per hour)                                                                                                                                                                    | ✅     |
| ADMIN-TABLES-OVERVIEW-006        | `?period=7d` returns `series.interval === '1d'` and `series.points.length === 7`; `?period=30d` returns `series.interval === '1d'` and `series.points.length === 30`                                                                                                                                    | ✅     |
| ADMIN-TABLES-OVERVIEW-007        | Aggregation invariant: `totals.tables === by_table.length`; `totals.total_rows === sum(by_table[].rowCount)`; `totals.soft_deleted_rows === sum(by_table[].softDeletedCount)`; `totals.writes_in_period === sum(by_table[].writesInPeriod) === sum(series.points[].writes)`                             | ✅     |
| ADMIN-TABLES-OVERVIEW-008        | `by_table[].lastWriteAt` is `null` for tables with zero writes ever and a parseable ISO 8601 UTC string (ends in `Z`) for tables with at least one write                                                                                                                                                | ✅     |
| ADMIN-TABLES-OVERVIEW-009        | Each successful call emits a `table.overview.queried` audit-log entry with `resource.type === 'table'` (singular, per audit-log domain catalog), severity `info`, result `success`, and the caller's actor block                                                                                        | ✅     |
| ADMIN-TABLES-OVERVIEW-010        | With records present, a multi-table app read at `?period=30d` reports each table's exact live (`rowCount`) vs soft-deleted (`softDeletedCount`) split, keeps an empty sibling table at zeros with `lastWriteAt: null`, and places every write in the bucket covering its `updated_at` (all others zero) | ✅     |
| ADMIN-TABLES-OVERVIEW-011        | A table declaring a `description` carries it on its `GET /api/admin/tables/overview` row, word for word, and a table declaring none carries no `description` key                                                                                                                                        | ✅     |
| ADMIN-TABLES-OVERVIEW-REGRESSION | Operator can sign in, fetch `/api/admin/tables/overview`, parse the canonical shape, drill into the audit log filtered by their `actorId` + `action=table.overview.queried`, and find the corresponding emit                                                                                            | ✅     |

### E2E spec ID → file mapping

| Spec ID range                                                                             | Spec file                             |
| ----------------------------------------------------------------------------------------- | ------------------------------------- |
| ADMIN-TABLES-OVERVIEW-001 .. ADMIN-TABLES-OVERVIEW-010 + ADMIN-TABLES-OVERVIEW-REGRESSION | `specs/admin/tables/overview.spec.ts` |

### Implementation References

- **API Schema**: `src/domain/models/api/admin/tables/overview.ts`
- **API Shared (period preset)**: `src/domain/models/api/admin/envelope/period-preset.ts`
- **API Shared (audit emit catalog)**: `src/domain/models/api/admin/audit-log/action-catalog.ts` (`table.overview.queried`)
- **Domain Schema (table-level metadata)**: `src/domain/models/app/tables/table.ts`
- **E2E Spec**: `specs/admin/tables/overview.spec.ts`

---

## Out of scope

- **Per-record drill-down** — the CRUD surface at `/api/tables/{slug}/records`.
- **`/api/admin/automations/overview`, `/api/admin/users/overview`, `/api/admin/buckets/overview`** — sibling overview endpoints with their own user-story files. They share the outer `{ totals, by_*, series }` envelope deliberately (see CC-2 below).

---

## Implementation Notes

- **`periodPresetSchema` and `seriesIntervalSchema`** are imported from `envelope/period-preset` and not redefined here.
- **The audit-log resource type is `'table'` (singular)**: per the rule stated in `src/domain/models/api/admin/audit-log/action-catalog.ts`, `resource.type` names the entity the action TARGETS. `table.overview.queried` targets the table itself, so it emits with `resource.type === 'table'` and `resource.id === 'overview'`. The rule is NOT "every `table.*` action carries singular `table`": `table.record.button.invoked` maps to the dotted sub-resource `table.record`, matching `form.submission` and `automation.run`.

- **`by_table[]` sort order**: alphabetical by `name`. Stable ordering is critical for dashboard rendering (sortable columns become predictable). This is enforced in the read path, not by relying on database row order.
- **`lastWriteAt` is nullable**: a freshly-created or freshly-imported empty table has no audit emits to derive a `lastWriteAt` from. The contract returns `null` rather than the table's own `created_at` because they answer different questions ("when did anyone touch it" vs "when did it come into existence"). The spec asserts `null` for at-least-one cold table when test data permits.
- **Audit emit on every call**: same pattern as the other overview endpoints. Volume is naturally low (operators check overviews about once per session, not per UI render).
- **Anti-enumeration applies as-is**: the admin-tier guard short-circuits before the handler runs, returning 404 for unauthenticated callers and non-admin roles.

---

## Resolved decisions

| #    | Decision                                                                                                                                                                                                                   | Source                                                    |
| ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| D1   | **Period preset is `'24h' \| '7d' \| '30d'`, default `'24h'`; series interval is derived (`1h` for `24h`, `1d` for `7d`/`30d`).** From `envelope/period-preset.ts`.                                                        | US-ADMIN-AUTOMATIONS-OVERVIEW                             |
| D5   | **Overview endpoints share the outer envelope `{ totals, by_*, series }`.** No `_admin: {...}` extras namespace on overview responses (overview is operator reflection, not a domain resource carrying admin-only fields). | US-ADMIN-AUTOMATIONS-OVERVIEW                             |
| CC-2 | **Symmetry across overview endpoints**: same query param, same series-interval derivation, same audit-emit pattern, same anti-enum semantics.                                                                              | ADR-012                                                   |
| C1   | RBAC: `auditor` is the minimum tier — read is allowed for all three admin tiers                                                                                                                                            | ADR-012                                                   |
| C2   | Anti-enumeration 404 for non-admin tiers and unauthenticated callers                                                                                                                                                       | ADR-012                                                   |
| C4   | Action code `table.overview.queried`; `resource.type` is the singular `'table'` because the action targets the table itself (see Implementation Notes)                                                                     | `src/domain/models/api/admin/audit-log/action-catalog.ts` |
