# Inspect Analytics Events

> **Feature Area**: Analytics - Raw Event Inspection API
> **Schema**: `src/domain/models/app/analytics/`
> **API Route**: `GET /api/analytics/events`

## US-ANALYTICS-INSPECT-EVENTS: Admin Raw Event Inspection Endpoint

**As a** developer with admin role,
**I want to** query raw analytics events via `GET /api/analytics/events`,
**so that** I can debug tracking issues, audit automation-emitted events, and build custom dashboards.

### Overview

The inspect events endpoint provides admin-only access to the raw `system.analytics_events` table. It supports pagination, filtering by `event_type`, `event_name`, date range, and `org_id`, and returns events with their full JSONB `properties` payload.

This complements the existing aggregated analytics endpoints (`/api/analytics/overview`, `/api/analytics/pages`, etc.) by providing row-level visibility into the unified event stream.

### Configuration

No additional app schema configuration is required. The endpoint is available whenever analytics is enabled.

### API

```
GET /api/analytics/events?event_type=track&limit=50&offset=0&from=2026-01-01&to=2026-04-15
```

**Query Parameters**:

| Parameter    | Type   | Required | Description                                       |
| ------------ | ------ | -------- | ------------------------------------------------- |
| `event_type` | string | No       | Filter by event type (`page_view`, `track`, etc.) |
| `event_name` | string | No       | Filter by event name (exact match)                |
| `from`       | string | No       | ISO 8601 start date (inclusive)                   |
| `to`         | string | No       | ISO 8601 end date (inclusive)                     |
| `limit`      | number | No       | Max results (default 50, max 1000)                |
| `offset`     | number | No       | Pagination offset (default 0)                     |

**Response** (200):

```json
{
  "events": [
    {
      "id": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
      "appName": "my-app",
      "eventType": "track",
      "eventName": "order-completed",
      "timestamp": "2026-04-15T10:30:00Z",
      "visitorHash": "abc123def456...",
      "sessionHash": "def456abc789...",
      "properties": {
        "orderId": "ORD-001",
        "total": 99.99,
        "currency": "USD"
      }
    }
  ],
  "pagination": {
    "total": 142,
    "limit": 50,
    "offset": 0,
    "hasMore": true
  }
}
```

### Acceptance Criteria

| Spec ID                          | Criterion                                                                                                                                                                                     | Status |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-ANALYTICS-INSPECT-EVENTS-001 | A signed-in non-admin asking for raw analytics events is answered 404, exactly as on the sibling analytics reports                                                                            | ✅     |
| API-ANALYTICS-INSPECT-EVENTS-002 | Endpoint supports pagination (`limit`/`offset`) and filtering (`event_type`, `from`/`to`)                                                                                                     | ✅     |
| API-ANALYTICS-INSPECT-EVENTS-003 | Response includes full JSONB `properties` for each event                                                                                                                                      | ✅     |
| API-ANALYTICS-INSPECT-EVENTS-004 | Under the default `audience-only` analytics profile, a read with no `event_type` lists the custom (`track`) events alone, and its `pagination.total` counts only them                         | ✅     |
| API-ANALYTICS-INSPECT-EVENTS-005 | Under the default `audience-only` analytics profile, an `event_type` other than `track` is answered 404, alone or with `event_name`, a window or paging, while `event_type=track` is answered | ✅     |
| API-ANALYTICS-INSPECT-EVENTS-006 | Under `profile: full`, a read with no `event_type` lists every event type and `event_type=page_view` is answered, every event carrying its visitor and session identifiers                    | ✅     |
| API-ANALYTICS-INSPECT-EVENTS-007 | Under the default `audience-only` analytics profile, each listed custom event answers `visitor_hash` and `session_hash` as `null`, the keys still present                                     | ✅     |

A non-admin is answered `404` on this endpoint, as on every other admin-only analytics report, so an admin surface never confirms it exists.

Under the default `analytics.profile: audience-only`, this endpoint lists custom events (`track`) and nothing else (`-004`), without visitor or session identifiers: both keys are present and `null`, so one visitor cannot be followed from one custom event to the next (`-007`). Page views, link clicks, scans, outbound clicks and form submissions are read through the aggregate reports instead, whose figures that profile rounds (see [Reports under the `audience-only` profile](../../as-business-admin/analytics/page-analytics.md#reports-under-the-audience-only-profile)). Asking for any other event type is answered `404`, whatever else the query carries, because under this profile those rows are not something this endpoint serves (`-005`). Under `profile: full` the endpoint answers every event type (`-006`).

### Implementation References

- **Schema**: `src/domain/models/app/analytics/` (analytics domain model)
- **API Route**: `src/presentation/api/analytics/routes.ts`

### Cross-References

- **Storage engine parity (SQLite + Postgres)** — the inspect-events endpoint reads from the same `analytics_events` table targeted by the SQLite-engine analytics specs declared in [`unified-events-model.md`](./unified-events-model.md):
  - `APP-ANALYTICS-COLLECT-PAGE-VIEWS-SQLITE-001` — page-view writes succeed against the sqlite-core `system_analytics_events` table
  - `APP-ANALYTICS-QUERY-TOP-PAGES-SQLITE-001` — top-pages aggregation parity
  - `APP-ANALYTICS-OVERVIEW-TIMESERIES-SQLITE-001` — daily time-series bucketing parity
  - `APP-ANALYTICS-TRAFFIC-SOURCES-SQLITE-001` — referrer + UTM-campaign aggregation parity
  - `APP-ANALYTICS-DEVICE-BREAKDOWN-SQLITE-001` — device-type + browser breakdown parity
