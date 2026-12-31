# Variant Analytics

> **Feature Area**: Admin - reading a link's target split (`GET /api/analytics/targets`)
> **Schema**: `src/domain/models/api/analytics/analytics.ts` (`analyticsTargetsResponseSchema`)
> **E2E Specs**: `specs/admin/links/variants.spec.ts`

---

## Overview

An A/B test is only worth running if you can read it. This is the reading half of
[advanced routing](../../../as-developer/links/advanced-routing.md): how a link's clicks split across
its targets, and which destination each share went to.

---

## US-ADMIN-LINKS-VARIANTS: Read how a link's traffic split across its targets

**As a** Sovrium operator running an experiment behind one address,
**I want to** see how a link's clicks divided between its targets,
**so that** I can tell which variant won without exporting the raw event feed and counting it myself.

### It is a sibling reader, not a new endpoint family

It is **not** at `/api/admin/links/:slug/variants`, because the click store has exactly one
aggregation path:

|                            |                                                                                                                                                                                       |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Duplication** — refused  | A second endpoint computing a breakdown the store computes.                                                                                                                           |
| **A new dimension** — fine | `targetIndex` is a JSONB property exactly like `deviceType`. Same `jsonExtractPath`, same parameterised where-clause, same `{ name, count, percentage }` shape, same window handling. |

So it lands beside `/devices` and `/campaigns`, narrowed the same way every other reader is:

```http
GET /api/analytics/targets?event_type=link_click&event_name=pricing&from=…&to=…
```

```json
{
  "targets": [
    {
      "name": "0",
      "count": 742,
      "percentage": 74.9,
      "destination": "https://example.com/pricing-a"
    },
    {
      "name": "1",
      "count": 249,
      "percentage": 25.1,
      "destination": "https://example.com/pricing-b"
    }
  ],
  "total": 991
}
```

### `destination` can be null, and that is the honest answer

The split is computed from click events, which record `targetIndex` — not the destination. If the link
has since been re-pointed or had a target removed, an index in the history may no longer map to
anything.

Reporting `null` rather than omitting the row keeps those clicks visible. Dropping them would make the
percentages silently stop summing to the total, and the operator would be reading a chart that had
quietly discarded the very traffic they changed the link because of.

### Reading a split that predates the experiment

`targetIndex` is recorded on **every** click, including for single-destination links, where it is
always `0`. So turning a plain link into an A/B test does not start its history from zero: the
pre-experiment traffic is attributed to index 0, and the report shows the before-and-after in one
series rather than two disconnected ones.

### Acceptance Criteria

| Spec ID                         | Criterion                                                                                                                                                                                            | Status |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| ADMIN-LINKS-VARIANTS-001        | The reader returns a per-target split narrowed by `event_name`                                                                                                                                       | ✅     |
| ADMIN-LINKS-VARIANTS-002        | Percentages are shares of that link's clicks and sum to 100 across the returned rows                                                                                                                 | ✅     |
| ADMIN-LINKS-VARIANTS-003        | Each row names the destination its index currently resolves to                                                                                                                                       | ✅     |
| ADMIN-LINKS-VARIANTS-004        | An index that no longer maps reports `destination: null` and keeps its clicks in the total                                                                                                           | ✅     |
| ADMIN-LINKS-VARIANTS-005        | A single-destination link reports one row at index 0 rather than an empty split                                                                                                                      | ✅     |
| ADMIN-LINKS-VARIANTS-006        | The reader answers 404 to a member and an anonymous caller, never 401 or 403                                                                                                                         | ✅     |
| ADMIN-LINKS-VARIANTS-007        | Under the default `audience-only` analytics profile, each target's `count` is rounded to the tens, `total` is the sum of the rounded counts, and each `percentage` is the share of its rounded count | ✅     |
| ADMIN-LINKS-VARIANTS-REGRESSION | Run a weighted link, read the split, re-point a target, and see the orphaned clicks still counted                                                                                                    | ✅     |

### Implementation References

- **Contract**: `src/domain/models/api/analytics/analytics.ts` — `analyticsTargetsResponseSchema`
- **Reader**: a `getTargets` sibling in `analytics-repository-live.ts`, on the same where-clause
- **Route**: `GET /api/analytics/targets` in `src/presentation/api/analytics/routes.ts`

### Cross-References

- [Advanced routing](../../../as-developer/links/advanced-routing.md) — where the split comes from
- [Click events](../../../as-developer/links/click-events.md) — the one-store rule this respects
