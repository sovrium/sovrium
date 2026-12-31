# Analytics Reader Event-Population Filter

> **Feature Area**: Analytics - Reader Query Filtering
> **Schema**: `src/domain/models/app/analytics/`
> **E2E Spec**: `specs/analytics/event-population-filter.spec.ts`

## US-ANALYTICS-EVENT-POPULATION-FILTER: A Reader Filter Reaches the Where-Clause

**As a** developer querying the analytics readers,
**I want to** have `?event_type=` and `?event_name=` narrow every reader's population,
**so that** an answer scoped to link clicks is never silently computed over page views.

### Overview

The aggregated readers all accept `event_type` and `event_name` alongside the
date window. Both are parsed once by `parseAnalyticsQuery`, then travel through
a route handler and a use-case before reaching the repository's shared
where-clause.

That journey is the risk. Each hop re-lists the fields it forwards by hand, and
a hop that omits a field drops it silently: the request still parses, the reader
still answers `200`, and the number it returns is plausible. The failure has no
error to surface — a click-shaped question comes back with page-view totals.

The acceptance criteria therefore assert a **population**, not a value. A filter
naming a population with zero rows must return **empty**, because "empty" and
"the page-view total" are precisely the two outcomes a dropped filter makes
indistinguishable.

Every criterion below is **paired with an unfiltered control**: a reader
returning empty for both the filtered and the unfiltered read would satisfy a
one-sided assertion while being broken in the opposite direction.

### API

```
GET /api/analytics/overview?event_type=link_click&from=2026-01-01&to=2026-04-15
```

**Filter parameters** (accepted by every reader listed above):

| Parameter    | Type   | Required | Description                                              |
| ------------ | ------ | -------- | -------------------------------------------------------- |
| `event_type` | string | No       | Narrow the population to one event type (`page_view`, …) |
| `event_name` | string | No       | Narrow the population to one event name (exact match)    |

### Acceptance Criteria

| Spec ID                      | Criterion                                                                                                                | Status |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------ | ------ |
| API-ANALYTICS-POPULATION-001 | `overview` reports zero page views for an absent population, while the same unfiltered read still sees the recorded view | ✅     |
| API-ANALYTICS-POPULATION-002 | `pages` returns an empty ranking for an absent population rather than the unfiltered top-pages list                      | ✅     |
| API-ANALYTICS-POPULATION-003 | `referrers` returns no rows for an absent population, since no referrer belongs to a population with no events           | ✅     |
| API-ANALYTICS-POPULATION-004 | `devices` returns an empty breakdown for an absent population, while the unfiltered read still returns device rows       | ✅     |
| API-ANALYTICS-POPULATION-005 | `campaigns` returns no rows for an absent population, since a population with no events contributes no campaign          | ✅     |
| API-ANALYTICS-POPULATION-006 | `targets` returns an empty per-target split for an absent population                                                     | ✅     |

### Implementation References

- **Route**: `src/presentation/api/analytics/routes.ts` (`parseAnalyticsQuery` and the six handlers)
- **Use cases**: `src/application/use-cases/analytics/query-*.ts`
- **Repository**: `src/infrastructure/database/repositories/analytics/analytics-repository-live.ts` (shared where-clause)

### Cross-References

- [`inspect-events.md`](./inspect-events.md) — the row-level reader that exposes the same `event_type` / `event_name` filters over raw events
- [`unified-events-model.md`](./unified-events-model.md) — the event stream all six readers aggregate
