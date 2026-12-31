# US-ADMIN-USERS-OVERVIEW: Read user-base health at a glance

> **Feature Area**: Admin Dashboard API — User Management
> **Schemas**:
>
> - API — `src/domain/models/api/admin/users/overview.ts`
> - API shared (period preset) — `src/domain/models/api/admin/envelope/period-preset.ts`
> - API shared (audit emit) — `src/domain/models/api/admin/audit-log/action-catalog.ts` (`user.overview.queried`)
>
> **API Routes**:
>
> - `GET /api/admin/users/overview`
>
> **E2E Specs**: `specs/admin/users/overview.spec.ts`
> **Status**: `[x]` Complete

---

## Overview

`GET /api/admin/users/overview` is the user-base overview of Sovrium's operator console. It shares the overview contract of `US-ADMIN-AUTOMATIONS-OVERVIEW`: the same `periodPresetSchema` and `resolvePeriodWindow()` from `src/domain/models/api/admin/envelope/period-preset.ts`, and the same `totals + series` body.

The endpoint surfaces three classes of information operators need before they delegate or escalate user-management work:

1. **Aggregate counts** — total users, recently active users (last 24h), and new signups within the requested period.
2. **Role distribution** — how many accounts hold each role the app can assign (the built-in `admin`, `member` and `viewer`, the admin-tier names `admin-editor`, `admin-viewer` and `operator`, and every role declared in `auth.roles`), every role listed with `0` when nobody holds it, plus how many accounts hold no role the app recognises. The role counts and that last count always add up to `totals.users`. Invitations nobody has accepted yet are counted apart, in `totals.invited`.
3. **Bucketed time series** — daily or hourly activity (signups, sessions started) over the requested period, using the 24h→1h, 7d→1d, 30d→1d mapping of ADR-012 D5.

### Why this is one endpoint, not several

`/api/admin/users/overview` deliberately returns _only_ aggregate metrics. It does **not** return:

- Per-user records (id, email, name) → that's `GET /api/auth/admin/list-users` (sibling story `admin-user-management.md`).
- Per-user detail (sessions, audit trail, ban status) → also covered by `admin-user-management.md`.

Splitting these by purpose keeps the response under 5 KB regardless of user count, and lets each tile in the dashboard read exactly the data it renders.

### Vision alignment (docs/vision/VISION.md)

A configuration-driven application platform must let its operators answer "is my user base healthy right now?" — total users, growth in the last day, role distribution — without paginating through `/api/auth/admin/list-users`. Sovrium's auth layer is the platform's identity perimeter; operators need a tile that surfaces a one-line summary of who is using the app and how. This endpoint is that tile. It also seeds the dashboard's most common user-management debugging flow: when `new_in_period` spikes, the operator drills from this overview into `admin-user-management.md`'s list endpoint filtered by `createdAt` to triage the new signups.

---

## US-ADMIN-USERS-OVERVIEW: Read user-base health at a glance

> **Three personas** — same endpoint, three role contexts. RBAC tiers are set by ADR-012; the other admin tiers (`operator`, `admin-editor`, `admin-viewer`) read the identical response shape.

**As a** Sovrium admin, **I want to** see total user counts, recently active users, new signups for the requested period, the number of accounts holding each role the app can assign, and a bucketed signup/session series, **so that** I can confirm at a glance that no abuse pattern is silently depleting our seat budget and decide whether to drill into the user list.

**As a** Sovrium operator, **I want to** read the same overview data, **so that** I can include user-base health snapshots in incident reports and on-call handoffs without needing user-mutation permissions (creating users, changing roles, banning users — all admin-only via `admin-user-management.md`).

**As a** Sovrium admin-viewer, **I want to** read the same shape my admins and operators see, **so that** my SOC2 / GDPR review documentation reflects the exact aggregate metrics that informed any remediation decisions, including the role-distribution snapshot at the time of audit.

### API Contract

| Endpoint                    | Method | Auth             | Notes                                                                                                                                                                                                                                                                                                                                         |
| --------------------------- | ------ | ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/api/admin/users/overview` | GET    | admin / operator | Returns the canonical `UsersOverviewResponse` shape. Anti-enumeration 404 for any non-admin tier. `Cache-Control: no-store`. Emits `user.overview.queried` audit event on success (severity: `info`). Accepts `?period=` with one of `24h`, `7d`, `30d` (default `24h`) — the shared `periodPresetSchema`. The endpoint runs on both engines. |

### Response shape (canonical)

```jsonc
{
  "totals": {
    "users": 142,
    "active_24h": 38,
    "new_in_period": 6,
    "roles": [
      { "name": "accountant", "count": 4 },
      { "name": "admin", "count": 2 },
      { "name": "admin-editor", "count": 0 },
      { "name": "admin-viewer", "count": 1 },
      { "name": "member", "count": 118 },
      { "name": "operator", "count": 3 },
      { "name": "viewer", "count": 13 },
    ],
    "without_role": 1,
    "invited": 5,
  },
  "series": {
    "interval": "1h",
    "points": [
      { "timestamp": "2026-05-08T13:00:00.000Z", "signups": 0, "sessions_started": 12 },
      { "timestamp": "2026-05-08T14:00:00.000Z", "signups": 1, "sessions_started": 8 },
      // ... 22 more 1h buckets, ascending by timestamp, dense (no gaps)
    ],
  },
}
```

| Field                              | Type                       | Source                                                                                                                                        | Constraint                                                                                                                                                  |
| ---------------------------------- | -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `totals.users`                     | non-negative int           | `count(*)` over `auth.user` excluding soft-deleted rows and invited accounts                                                                  | Equals `sum(roles[].count) + without_role` (invariant — every account is counted once)                                                                      |
| `totals.active_24h`                | non-negative int           | `count(distinct user_id)` over `auth.session` rows whose `updated_at >= now() - 24h`                                                          | **Always** a 24h window — does NOT scale with `?period`. The dashboard footer always shows "today" regardless of which tile filter is active                |
| `totals.new_in_period`             | non-negative int           | `count(*)` over `auth.user` rows whose `created_at >= now() - period_offset`                                                                  | Subset of `users`; scales with `?period` (24h / 7d / 30d). Equals the sum of `series.points[].signups` per the dense-series invariant                       |
| `totals.roles`                     | array of `{ name, count }` | One entry per role the app can assign — the names `GET /api/admin/roles` answers — with `count(*)` of accounts whose stored role is that name | Sorted by name as the roles endpoint sorts them; every assignable role present, `0` when nobody holds it; excludes invited accounts                         |
| `totals.without_role`              | non-negative int           | `count(*)` of accounts whose stored role is empty or is not an assignable role                                                                | Such an account is granted nothing; the stored value is not echoed; excludes invited accounts                                                               |
| `totals.invited`                   | non-negative int           | `count(*)` of placeholder accounts provisioned by an invitation nobody has accepted, expired or not                                           | Counted nowhere else: not in `users`, `roles`, `without_role`, `new_in_period` or the series                                                                |
| `series.interval`                  | enum (`1h` \| `1d`)        | Mapped from `?period` via `resolvePeriodWindow()`: `24h` → `1h`; `7d`/`30d` → `1d`                                                            | Set by ADR-012 D5                                                                                                                                           |
| `series.points`                    | array of bucket rows       | `GROUP BY date_trunc(interval, created_at)` for `signups`; `GROUP BY date_trunc(interval, started_at)` for `sessions_started`                 | Dense (empty buckets present with `signups=0`, `sessions_started=0`); ascending by `timestamp`; bucket count ≈ 24 for `24h`, ≈ 7 for `7d`, ≈ 30 for `30d`   |
| `series.points[].timestamp`        | ISO 8601 UTC               | Start of the bucket                                                                                                                           | For 1h buckets: minute and second components zeroed. For 1d buckets: time component zeroed (start-of-day UTC)                                               |
| `series.points[].signups`          | non-negative int           | `count(*)` per bucket on `auth.user.created_at`                                                                                               | All users whose `created_at` falls in `[bucket_start, bucket_start + interval)` (half-open)                                                                 |
| `series.points[].sessions_started` | non-negative int           | `count(*)` per bucket on `auth.session.created_at`                                                                                            | All sessions whose `created_at` falls in `[bucket_start, bucket_start + interval)`. May exceed `signups` (returning users open sessions without signing up) |

### Acceptance Criteria

| Spec ID                           | Criterion                                                                                                                                                                                                                                                                                                 | Status |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| ADMIN-USERS-OVERVIEW-001          | `admin` role receives 200 with the canonical response shape (parses against `usersOverviewResponseSchema`)                                                                                                                                                                                                | ✅     |
| ADMIN-USERS-OVERVIEW-002          | `operator` role receives 200 with the same canonical shape                                                                                                                                                                                                                                                | ✅     |
| ADMIN-USERS-OVERVIEW-004          | Unauthenticated caller receives 404 (not 401/403) per anti-enumeration                                                                                                                                                                                                                                    | ✅     |
| ADMIN-USERS-OVERVIEW-005          | Default period is `24h`: `totals.users` counts every account created in the test, `series.interval = '1h'`, and the series carries ≈ 24 dense points                                                                                                                                                      | ✅     |
| ADMIN-USERS-OVERVIEW-006          | `?period=7d` returns `series.interval = '1d'` with ≈ 7 dense points; the sum of `series.points[].signups` equals `totals.new_in_period` for the 7d window                                                                                                                                                 | ✅     |
| ADMIN-USERS-OVERVIEW-REGRESSION   | Operator can sign in, fetch `/api/admin/users/overview`, switch the period and see the series step from hourly to daily, and be refused with a 404 once signed out                                                                                                                                        | ✅     |
| ADMIN-USERS-OVERVIEW-007          | The role breakdown lists every role the app can assign (built-in, admin-tier and declared), sorted as the roles endpoint sorts them, and counts each account under the role it holds: a viewer under `viewer`, never under `member`                                                                       | ✅     |
| ADMIN-USERS-OVERVIEW-008          | A role nobody holds is listed with a count of `0`, and the names listed are exactly the names the roles endpoint answers                                                                                                                                                                                  | ✅     |
| ADMIN-USERS-OVERVIEW-009          | An account whose stored role is empty or no longer declared is counted in `without_role` and under no role, and the role counts plus `without_role` add up to `totals.users`                                                                                                                              | ✅     |
| ADMIN-USERS-OVERVIEW-010          | An invitation nobody has accepted is counted in `totals.invited` and not in `totals.users`, the role counts or the period's signups; once accepted, its account is counted under its role                                                                                                                 | ✅     |
| ADMIN-USERS-OVERVIEW-011          | `GET /api/admin/roles` gives each role the `description` its `auth.roles` entry declares, verbatim, and `null` for a role the configuration does not describe, so a role picker can say what each role is for                                                                                             | ✅     |
| ADMIN-USERS-OVERVIEW-012          | `GET /api/admin/users` lists the population `GET /api/admin/users/overview` counts: an invitee who has not accepted is not listed, its `total` equals `totals.users`, the invitation stays listed by `GET /api/admin/invitations`, and once accepted the account is listed and both figures move together | ✅     |
| ADMIN-USERS-OVERVIEW-013          | GET /api/admin/users narrows on consoleAccess, composing with the other filters, keeps a custom role on the side its level puts it, and refuses any other value                                                                                                                                           | ✅     |
| ADMIN-USERS-OVERVIEW-014          | Each row of GET /api/admin/users says whether it is the caller’s own account, true on one row and false on every other                                                                                                                                                                                    | ✅     |
| ADMIN-USERS-OVERVIEW-015          | Each role of GET /api/admin/roles says whether its holders can open the console, a declared role by its level                                                                                                                                                                                             | ✅     |
| ADMIN-USERS-OVERVIEW-REGRESSION-2 | An operator reviews who holds which role — declared roles, an account no role recognises and a pending invitation — and the counts add up (regression)                                                                                                                                                    | ✅     |

### Who can open the console (`-013` .. `-015`)

The Users filter asks a plain question, so the directory answers it: `consoleAccess=yes|no` narrows on the same predicate the console's own gate applies, and a role declared by the app lands on the side its level puts it. `GET /api/admin/roles` says the same per role, which is what the filter's hint line prints. Each directory row also says whether it is the caller's own (`self`): the row menu needs that, and a row action's `visibleWhen` already reads a row field.

### E2E spec ID → file mapping

| Spec ID range                                                                                                              | Spec file                            |
| -------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| ADMIN-USERS-OVERVIEW-001 .. ADMIN-USERS-OVERVIEW-015 + ADMIN-USERS-OVERVIEW-REGRESSION + ADMIN-USERS-OVERVIEW-REGRESSION-2 | `specs/admin/users/overview.spec.ts` |

### Implementation References

- **API Schema**: `src/domain/models/api/admin/users/overview.ts`
- **API Shared (period preset)**: `src/domain/models/api/admin/envelope/period-preset.ts`
- **API Shared (audit emit catalog)**: `src/domain/models/api/admin/audit-log/action-catalog.ts` (`user.overview.queried`)
- **E2E Spec**: `specs/admin/users/overview.spec.ts`

### Role breakdown per assignable role (DEC-319)

- `totals.roles` lists every role the app can assign — the set `GET /api/admin/roles` answers — as `{ name, count }` rows in the same order, every role present with `0` when nobody holds it. An app with no `auth.roles` lists six: `admin`, `admin-editor`, `admin-viewer`, `member`, `operator`, `viewer`.
- `totals.without_role` counts the accounts whose stored role is empty or not assignable — a role removed from the configuration, for instance. Such an account is granted nothing, and the count keeps it visible instead of folding it into a role.
- `totals.invited` counts the placeholder accounts of invitations nobody has accepted. They are not users yet: they cannot sign in and are granted nothing, so they are left out of `users`, the role counts, `new_in_period` and the series.
- `sum(roles[].count) + without_role = users`.

The MCP tool `{app}_admin_users_overview` answers this body unchanged, so `APP-AI-MCP-ADMINP-PEOPLE-010` follows the same rule.

---

## Out of scope

- **Per-user list, detail, role mutations, ban, impersonation** → covered by `admin-user-management.md` via the `/api/auth/admin/*` Better Auth admin endpoints. This overview is the aggregate tile that operators read **before** drilling into those endpoints.
- **Custom date ranges** (`?from=...&to=...`).

---

## Implementation Notes

- **The period preset is imported, never redeclared**: `periodPresetSchema` and `resolvePeriodWindow()` come from `src/domain/models/api/admin/envelope/period-preset.ts`. The mapping (24h → 1h; 7d/30d → 1d) lives in `resolvePeriodWindow()`, so consumers do not derive it independently.

- **Dense series (no sparse buckets)**: Empty buckets are present in the response with `signups = 0` and `sessions_started = 0`. This is the dashboard contract — chart libraries should not have to gap-fill. The handler MUST emit a row for every bucket in the period, even if no signups or sessions occurred.
- **`totals.active_24h` is fixed-window, not period-scoped**: regardless of `?period`, `active_24h` always reflects the last 24 hours of session activity. This is deliberate — the dashboard footer ("Today: 38 active users, 6 new signups") should not change when the operator clicks the 7d / 30d tab. Only `new_in_period` and `series` scale with `?period`.
- **`totals.new_in_period` agrees with the series**: the sum of `series.points[].signups` equals `totals.new_in_period`. This is asserted as part of AC-006 at 7d granularity, where the off-by-one risk at the bucket boundary is most visible. The handler MUST compute both from the same query window or guarantee equivalence by construction.
- **`totals.roles` covers every assignable role**: the names come from the app's role vocabulary, not from the data, so the list is the same for every period and data state, and a declared role nobody holds is listed with `0`. An account whose stored role is outside that vocabulary is counted in `without_role`, never folded into a role. Invited accounts are counted in `invited` and nowhere else (DEC-319).
- **Cross-schema query**: aggregations span `auth.user` (totals, role distribution, signups) and `auth.session` (active_24h, sessions_started). Both live in the `auth` PostgreSQL schema (per Better Auth's `pgSchema('auth')` isolation). The handler runs against both in a single transaction or two parallel queries — implementation choice, not a contract concern.
- **`Cache-Control: no-store`**: the figures move with every write and the answer depends on who asks, so no copy of it is kept.
- **Audit emit on every call**: this endpoint emits one `user.overview.queried` entry per HTTP call — no cold-start optimization, no per-cursor de-duplication (the response is non-paginated). Volume is naturally low (operators check the overview a handful of times per session).
- **Anti-enumeration applies as-is**: `requireAdminTier` short-circuits before the handler runs, returning 404 for unauthenticated callers and non-admin roles. The handler does not need to think about it.
- **PII does NOT leak via aggregates**: `series.points` carries integer counts only. No user IDs, no email addresses, no names. This is the read-only-tier safe surface — operators get the count, the per-user drill-down requires the `admin-user-management.md` endpoints (which have their own RBAC and audit emit).

---

## Resolved decisions

| #    | Decision                                                                                                                                                          | Source                                 |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| D5   | `series` rollup with fixed buckets: 24h → 1h; 7d/30d → 1d. Dense, ascending-by-timestamp, no sparse gaps. Per-point metrics are `signups` and `sessions_started`. | ADR-012 D5                             |
| CC-2 | Shared period preset enum (`24h`, `7d`, `30d`, default `24h`), imported from `envelope/period-preset.ts`.                                                         | `US-ADMIN-AUTOMATIONS-OVERVIEW`        |
| C1   | RBAC: `auditor` is the minimum tier — read is allowed for all three admin tiers                                                                                   | ADR-012 §"RBAC tier per endpoint type" |
| C2   | Anti-enumeration 404 for non-admin tiers and unauthenticated callers                                                                                              | ADR-012                                |
| C3   | `Cache-Control: no-store`                                                                                                                                         | The figures move with every write      |
| C4   | Action code `user.overview.queried` (singular `user.*` namespace)                                                                                                 | ADR-012 D10                            |
