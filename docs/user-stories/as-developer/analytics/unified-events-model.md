# Unified Analytics Events Model

> **Feature Area**: Analytics - Unified Event Storage
> **Schema**: `src/domain/models/app/analytics/`

## US-ANALYTICS-UNIFIED-EVENTS-MODEL: Event Type Discriminator Schema

**As a** developer,
**I want to** store all analytics events in a single `system.analytics_events` table with an `event_type` discriminator column,
**so that** page views, custom track calls, and future event sources share one storage layer with consistent privacy primitives.

### Overview

Sovrium unifies analytics storage from a dedicated page-view table into a single `system.analytics_events` table. Each row carries an `event_type` discriminator (`'page_view'`, `'track'`, and extensible for future sources like AI calls, approvals, or webhooks) plus a `properties JSONB` column for flexible, event-specific payloads.

This follows industry-standard patterns used by PostHog, Mixpanel, and Amplitude -- but self-hosted with no external dependencies, aligning with Sovrium's digital sovereignty principle.

### Table Schema

```
system.analytics_events
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid()
  app_name        TEXT NOT NULL
  event_type      TEXT NOT NULL          -- 'page_view' | 'track' | extensible
  event_name      TEXT                   -- written on every event: path for page_view, custom name for track, host for outbound_click
  org_id          TEXT                   -- never written: visits are counted for the whole app
  timestamp       TIMESTAMPTZ NOT NULL DEFAULT now()
  visitor_hash    TEXT NOT NULL          -- server-computed visitor identifier
  session_hash    TEXT NOT NULL          -- server-computed session identifier
  properties      JSONB NOT NULL DEFAULT '{}'
```

For `page_view` events, `event_name` is the page path as stored in `properties.path` (without its query string under `audience-only`), and `properties` contains: `path`, `referrerDomain`, `deviceType`, `browserName`, `osName`, `language`; on `full` also `title`, `referrerUrl`, the `utm*` values and the `screen*` dimensions. No country is stored: the engine reads no country header. Page views stored before `event_name` was written for them keep a null `event_name` and are returned unchanged.

For `outbound_click` events, `event_name` is the destination host name, and `properties` holds `href`, `hostname`, `pagePath` and the device keys.

For `track` events, `properties` contains arbitrary key-value metadata supplied by the automation action or API call.

### Acceptance Criteria

| Spec ID                                | Criterion                                                                                                                                                                            | Status |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-ANALYTICS-UNIFIED-EVENTS-MODEL-001 | Analytics events table uses `event_type` discriminator column to distinguish event sources                                                                                           | ✅     |
| APP-ANALYTICS-UNIFIED-EVENTS-MODEL-002 | `properties` JSONB column stores event-specific payload (page-view fields for page_view, custom metadata for track)                                                                  | ✅     |
| APP-ANALYTICS-UNIFIED-EVENTS-MODEL-003 | Shared privacy primitives (visitor hashing, DNT respect, retention policy) apply to all event types uniformly                                                                        | ✅     |
| APP-ANALYTICS-UNIFIED-EVENTS-MODEL-004 | Events are counted for the whole app: `org_id` is answered empty, for an app serving customer organisations too, and only staff read them                                            | ✅     |
| APP-ANALYTICS-UNIFIED-EVENTS-MODEL-005 | Every stored event carries an `event_name`: a page view's path (query-free under the default profile), so the `event_name` filter finds it, and an outbound click's destination host | ✅     |

### Storage-Engine Parity (SQLite)

The unified `analytics_events` table is exercised by both the Postgres and SQLite query paths. The per-endpoint storage-engine parity AC rows live alongside each endpoint's existing AC table in [`as-business-admin/analytics/page-analytics.md`](../../as-business-admin/analytics/page-analytics.md):

- `APP-ANALYTICS-COLLECT-PAGE-VIEWS-SQLITE-001` — POST /api/analytics/collect writes to `system_analytics_events` under SQLite (under `US-ANALYTICS-PAGE-ANALYTICS-002`)
- `APP-ANALYTICS-OVERVIEW-TIMESERIES-SQLITE-001` — daily time-series bucketing parity (`US-ANALYTICS-PAGE-ANALYTICS-003`)
- `APP-ANALYTICS-QUERY-TOP-PAGES-SQLITE-001` — top-pages aggregation parity (`US-ANALYTICS-PAGE-ANALYTICS-004`)
- `APP-ANALYTICS-TRAFFIC-SOURCES-SQLITE-001` — referrer + UTM-campaign aggregation parity (`US-ANALYTICS-PAGE-ANALYTICS-005`)
- `APP-ANALYTICS-DEVICE-BREAKDOWN-SQLITE-001` — device-type + browser breakdown parity (`US-ANALYTICS-PAGE-ANALYTICS-006`)

These specs share this unified-events-model's schema but vary the underlying storage engine — they assert that the SQLite query path (`json_extract` + `system_analytics_events`) produces the same response shapes as the Postgres path (`->>` + `system.analytics_events`).

### Consumers

The discriminator's whole point is that a new event source costs no DDL. The populations:

| `event_type`      | Written by                                                 |
| ----------------- | ---------------------------------------------------------- |
| `page_view`       | the browser beacon                                         |
| `track`           | the `analytics/track` automation action                    |
| `form_submission` | form submission handling                                   |
| `link_click`      | a `/l/{slug}` redirect ([links](../links/click-events.md)) |
| `qr_scan`         | the same, when the QR marker is present                    |
| `outbound_click`  | the tracking script, on an external anchor                 |

### Design Rationale

See [DEC-019: Unified analytics events table](../../decisions.md#dec-019-unified-analytics-events-table) for the full ADR.

**Key trade-offs**:

- **Single table vs per-source tables**: One table with a discriminator avoids 6+ near-duplicate tables, shares one GIN index for ad-hoc JSONB filters, and provides a unified retention/purge mechanism.
- **Promoted columns vs all-JSONB**: `event_type`, `event_name`, `org_id`, `visitor_hash`, `session_hash`, and `timestamp` are promoted to top-level columns for efficient WHERE/GROUP BY queries. Everything else goes in JSONB.
- **Shared rules**: Visitor and session identifiers are computed on the server (the script sends none and sets no cookie), DNT is respected globally, and retention policies apply uniformly to all event types. Rows still hold page paths, titles, full referrers and similar properties, so whether visitors must consent is the operator's assessment.

### Implementation References

- **Schema**: `src/domain/models/app/analytics/index.ts` (extends existing analytics config)
