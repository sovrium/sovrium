# US-ADMIN-AUTOMATIONS-OVERVIEW: Read automation engine health at a glance

> **Feature Area**: Admin Dashboard API — Automations
> **Schemas**:
>
> - API — `src/domain/models/api/admin/automations/overview.ts`
> - API shared (period preset) — `src/domain/models/api/admin/envelope/period-preset.ts`
> - API shared (audit emit) — `src/domain/models/api/admin/audit-log/action-catalog.ts` (`automation.overview.queried`)
>
> **API Routes**:
>
> - `GET /api/admin/automations/overview`
>
> **E2E Specs**: `specs/admin/automations/overview.spec.ts`
> **Status**: `[x]` Complete

---

## Overview

`GET /api/admin/automations/overview` answers with three classes of data: period-aware aggregate counters (`totals`), a bucketed time series (`series`), and a derived health metric (`success_rate`). The users, tables and buckets overviews share this shape.

The endpoint reads the shared **period preset** (`24h | 7d | 30d`) in `src/domain/models/api/admin/envelope/period-preset.ts`. The mapping from preset to bucket interval (24h → 1h buckets; 7d/30d → 1d buckets) is fixed by ADR-012 D5. It runs the same on SQLite and PostgreSQL.

### Why this is one endpoint, not several

`/api/admin/automations/overview` deliberately returns _only_ aggregate metrics over the requested period. It does **not** return:

- Per-automation breakdowns (top-N failed automations, per-name run counts) → `/api/admin/automations/runs` (`US-ADMIN-AUTOMATIONS-RUNS-LIST`)
- Per-run detail (step traces, payloads, error stacks) → `/api/admin/automations/runs/:runId`
- Latency percentiles (`p50_ms`, `p95_ms`)

Splitting these by purpose keeps the response small regardless of automation count, and lets each tile in the dashboard read exactly the data it renders.

### Vision alignment (docs/vision/VISION.md)

Operators must be able to answer "are my automations healthy right now?" in the time it takes to refresh a tab — not three clicks deep into a per-run drill-down. Sovrium's automation engine is the platform's main side-effect surface (webhooks fire, emails send, tables mutate); operators need a tile that surfaces total runs, failure count, and a 24-hour trend in a single round-trip. When the failure count is non-zero, the operator drills from the overview into `/api/admin/automations/runs?status=failed`.

---

## US-ADMIN-AUTOMATIONS-OVERVIEW: Read automation engine health at a glance

> **Three personas** — same endpoint, three role contexts. RBAC tiers are set by ADR-012; the operator and auditor tiers read the identical response shape.

**As a** Sovrium admin, **I want to** see total automation run counts, failure counts, and a bucketed time series for the requested period, **so that** I can confirm at a glance that no automation is silently misbehaving and decide whether to drill into the runs list.

**As a** Sovrium operator, **I want to** read the same overview data, **so that** I can include automation-engine health snapshots in incident reports and on-call handoffs without needing schema-mutation permissions.

**As a** Sovrium auditor, **I want to** read the same shape my admins and operators see, **so that** my SOC2 / GDPR review documentation reflects the exact aggregate metrics that informed any remediation decisions.

### API Contract

| Endpoint                          | Method | Auth             | Notes                                                                                                                                                                                                                                                                                                                                                       |
| --------------------------------- | ------ | ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/api/admin/automations/overview` | GET    | admin / operator | Returns the canonical `AutomationsOverviewResponse` shape. Anti-enumeration 404 for any non-admin tier. `Cache-Control: no-store`. Emits `automation.overview.queried` audit event on success (severity: `info`). Accepts `?period=` with one of `24h`, `7d`, `30d` (default `24h`). The endpoint runs in both runtime modes (`postgres` and `sqlite-aio`). |

### Response shape

```jsonc
{
  "totals": {
    "automations": 3,
    "runs_24h": 1243,
    "failures_24h": 45,
    "success_rate": 0.964,
  },
  "series": {
    "interval": "1h",
    "points": [
      { "timestamp": "2026-05-08T13:00:00.000Z", "runs": 52, "failures": 1 },
      { "timestamp": "2026-05-08T14:00:00.000Z", "runs": 48, "failures": 0 },
      // ... 22 more 1h buckets, ascending by timestamp, dense (no gaps)
    ],
  },
  // The same buckets again, at the top level, in the same order
  "points": [
    { "timestamp": "2026-05-08T13:00:00.000Z", "runs": 52, "failures": 1 },
    // ...
  ],
}
```

| Field                       | Type                         | Source                                                                              | Constraint                                                                                                                                     |
| --------------------------- | ---------------------------- | ----------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `totals.automations`        | non-negative int             | `count(*)` over the app schema's `automations[]` array                              | Reflects the configured definition count, not the runtime trigger count                                                                        |
| `totals.runs_24h`           | non-negative int             | `count(*)` over `automation_runs` rows where `started_at >= now() - 24h`            | **Always** a 24h window — does NOT scale with `?period`. The dashboard footer always shows "today" regardless of which tile filter is active   |
| `totals.failures_24h`       | non-negative int             | Same query as `runs_24h` filtered by `status = 'failed'`                            | Subset of `runs_24h`; `failures_24h ≤ runs_24h`                                                                                                |
| `totals.success_rate`       | float in `[0, 1]`, or `null` | `(period_runs - period_failures) / period_runs`, scoped to the **requested** period | `null` when `period_runs = 0`: there is no rate to report (`-011`)                                                                             |
| `series.interval`           | enum (`1h` \| `1d`)          | Mapped from `?period`: `24h` → `1h`; `7d`/`30d` → `1d`                              | Set by ADR-012 D5                                                                                                                              |
| `series.points`             | array of bucket rows         | `GROUP BY date_trunc(interval, started_at)`                                         | Dense (empty buckets present with `runs=0`, `failures=0`); ascending by `timestamp`; bucket count ≈ 24 for `24h`, ≈ 7 for `7d`, ≈ 30 for `30d` |
| `series.points[].timestamp` | ISO 8601 UTC                 | Start of the bucket                                                                 | For 1h buckets: minute and second components zeroed. For 1d buckets: time component zeroed (start-of-day UTC).                                 |
| `series.points[].runs`      | non-negative int             | `count(*)` per bucket                                                               | All runs whose `started_at` falls in `[bucket_start, bucket_start + interval)` (half-open)                                                     |
| `series.points[].failures`  | non-negative int             | Subset filtered by `status = 'failed'`                                              | `failures ≤ runs` per point                                                                                                                    |
| `points`                    | array of bucket rows         | The same rows as `series.points`                                                    | Equal to `series.points`, same order. A chart reads its rows from one top-level key of its read and cannot reach a nested array                |

### Acceptance Criteria

| Spec ID                               | Criterion                                                                                                                                                                                                                                                                                                                  | Status |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| ADMIN-AUTOMATIONS-OVERVIEW-001        | `admin` role receives 200 with the canonical response shape (parses against `automationsOverviewResponseSchema`)                                                                                                                                                                                                           | ✅     |
| ADMIN-AUTOMATIONS-OVERVIEW-002        | `operator` role receives 200 with the same canonical shape                                                                                                                                                                                                                                                                 | ✅     |
| ADMIN-AUTOMATIONS-OVERVIEW-004        | Unauthenticated caller receives 404 (not 401/403) per anti-enumeration                                                                                                                                                                                                                                                     | ✅     |
| ADMIN-AUTOMATIONS-OVERVIEW-005        | Default period is `24h`: a request with no `?period` query param returns `series.interval = '1h'` and a series whose point count is ≈ 24                                                                                                                                                                                   | ✅     |
| ADMIN-AUTOMATIONS-OVERVIEW-006        | `?period=7d` returns `series.interval = '1d'` with a series whose point count is ≈ 7                                                                                                                                                                                                                                       | ✅     |
| ADMIN-AUTOMATIONS-OVERVIEW-007        | `?period=30d` returns `series.interval = '1d'` with a series whose point count is ≈ 30                                                                                                                                                                                                                                     | ✅     |
| ADMIN-AUTOMATIONS-OVERVIEW-008        | Each successful call emits an `automation.overview.queried` audit-log entry with `resource.type='automation'`, severity `info`, result `success`, and the caller's actor block                                                                                                                                             | ✅     |
| ADMIN-AUTOMATIONS-OVERVIEW-009        | The response also carries a top-level `points` array holding the same buckets as `series.points`, in the same order, for every period, so a chart can bind it by one flat key                                                                                                                                              | ✅     |
| ADMIN-AUTOMATIONS-OVERVIEW-010        | Routine runs (as the runs list defines them) are counted apart: each bucket's `runs` and `totals.runs_24h` count the runs that are about something, every failure included, and a new `routineRuns` and `totals.routine_runs_24h` count the routine ones; `failures` is unchanged and `success_rate` still reads every run | ✅     |
| ADMIN-AUTOMATIONS-OVERVIEW-011        | Over a period holding no run, `totals.success_rate` is `null` rather than 1, since there is no rate to report, and the console's Success rate card shows « — » rather than 100%                                                                                                                                            | ✅     |
| ADMIN-AUTOMATIONS-OVERVIEW-REGRESSION | Operator can sign in, fetch `/api/admin/automations/overview`, parse the canonical response shape, and find the corresponding `automation.overview.queried` entry in `/api/admin/audit-log` filtered by their `actorId`                                                                                                    | ✅     |

### E2E spec ID → file mapping

| Spec ID range                                                                                            | Spec file                                  |
| -------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| ADMIN-AUTOMATIONS-OVERVIEW-001 .. ADMIN-AUTOMATIONS-OVERVIEW-011 + ADMIN-AUTOMATIONS-OVERVIEW-REGRESSION | `specs/admin/automations/overview.spec.ts` |

### Implementation References

- **API Schema**: `src/domain/models/api/admin/automations/overview.ts`
- **API Shared (period preset)**: `src/domain/models/api/admin/envelope/period-preset.ts`
- **API Shared (audit emit catalog)**: `src/domain/models/api/admin/audit-log/action-catalog.ts` (`automation.overview.queried`)
- **E2E Spec**: `specs/admin/automations/overview.spec.ts`

---

## Out of scope

- **Per-automation breakdowns** (top-N failed by name, per-name run counts, slowest runs) → `US-ADMIN-AUTOMATIONS-RUNS-LIST`, the natural drill-down from this overview.
- **Latency percentiles** (`p50_ms`, `p95_ms`).
- **A live stream of run changes.**

---

## Implementation Notes

- **Schemas**: response and query schemas are in `src/domain/models/api/admin/automations/overview.ts`; the period preset (`periodPresetSchema`, `resolvePeriodWindow()`) is in `envelope/period-preset.ts` and shared by every overview endpoint, which never re-declares the enum.
- **Bucket interval mapping is fixed**: 24h → 1h; 7d/30d → 1d. It lives in `resolvePeriodWindow()` so consumers do not derive it independently (ADR-012 D5).
- **Dense series (no sparse buckets)**: Empty buckets are present in the response with `runs = 0` and `failures = 0`, so a chart never has to gap-fill.
- **`totals.runs_24h` is fixed-window, not period-scoped**: regardless of `?period`, `runs_24h` and `failures_24h` always reflect the last 24 hours. The dashboard footer ("Today: 1243 runs, 45 failures") does not change when the operator picks 7d or 30d. Only `success_rate` and `series` scale with `?period`.
- **`success_rate` is `null` on an empty period** (`-011`): there is no rate to report.
- **`Cache-Control: no-store`**: the figures move with every write and the answer depends on who asks, so no copy of it is kept.
- **Audit emit on every call**: one `automation.overview.queried` entry per HTTP call.
- **Anti-enumeration**: the admin gate answers 404 to unauthenticated callers and non-admin roles before the handler runs.

---

## Resolved decisions

| #   | Decision                                                                                          | Source                                 |
| --- | ------------------------------------------------------------------------------------------------- | -------------------------------------- |
| D5  | `series` rollup with fixed buckets. 24h → 1h; 7d/30d → 1d. Dense, ascending by timestamp, no gaps | ADR-012 D5                             |
| C1  | RBAC: `auditor` is the minimum tier — read is allowed for all three admin tiers                   | ADR-012 §"RBAC tier per endpoint type" |
| C2  | Anti-enumeration 404 for non-admin tiers and unauthenticated callers                              | ADR-012                                |
| C3  | `Cache-Control: no-store`                                                                         | The figures move with every write      |
| C4  | Its own audit action code, `automation.overview.queried`                                          | ADR-012 D10 (per-endpoint codes only)  |
| C6  | No `_admin` envelope: an overview aggregates and carries no per-resource extras                   | ADR-012 D3                             |
