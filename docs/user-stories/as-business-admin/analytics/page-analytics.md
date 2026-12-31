# Page Analytics

> **Feature Area**: Analytics - Built-in First-Party Page Analytics
> **Schema**: `src/domain/models/app/analytics/`
> **API Routes**: `GET /api/analytics/overview`, `GET /api/analytics/pages`, `GET /api/analytics/referrers`, `GET /api/analytics/devices`, `GET /api/analytics/campaigns`, `POST /api/analytics/collect`
> **E2E Specs**: `specs/app/analytics/`, `specs/api/analytics/`

---

## Overview

Sovrium provides a built-in, self-hosted, first-party analytics engine for tracking page views on static pages. The analytics system is privacy-first (no cookies, GDPR-friendly), requires zero external dependencies, and provides business admins with traffic insights including page views, unique visitors, sessions, referrer tracking, UTM campaign analysis, and device breakdowns.

Analytics is configured via the `analytics` property in the app schema YAML. When enabled (default), a lightweight tracking script (~1KB) is automatically injected into pages to collect page view data via `navigator.sendBeacon()`.

> **Storage**: Page view events are stored in the unified `system.analytics_events` table with `event_type = 'page_view'`. Page-view-specific fields (path, referrer, UTM parameters, device/browser info, screen dimensions) are stored in the `properties` JSONB column. See [Unified Events Model](../../as-developer/analytics/unified-events-model.md) for the full table schema and rationale (DEC-019).

---

## US-ANALYTICS-PAGE-ANALYTICS-001: Configure Analytics Tracking

**As a** developer,
**I want to** enable built-in analytics via the app schema YAML,
**so that** page views are automatically tracked without external dependencies.

### Configuration

```yaml
# Minimal — analytics enabled with defaults
name: my-app
analytics: true

# Full configuration — the object form overrides individual settings
name: my-app
analytics:
  retentionDays: 365
  excludedPaths:
    - /admin/*
    - /api/*
  profile: audience-only
```

### Defaults

**There is no `enabled` property.** Presence is the switch: `analytics: true` enables the engine with
the defaults below, `analytics: { … }` enables it with overrides, and `analytics: false` — or omitting
the key entirely — disables it, mounting no endpoints. An `analytics.enabled` key is REJECTED at decode
time, so a config written that way does not boot.

| Property        | Default         | Range/Values             | Description                                |
| --------------- | --------------- | ------------------------ | ------------------------------------------ |
| `retentionDays` | `365`           | 1-730                    | Days to retain analytics data              |
| `excludedPaths` | `[]`            | string[] (glob patterns) | URL patterns to exclude from tracking      |
| `profile`       | `audience-only` | `audience-only`, `full`  | Which fields each event stores (see below) |

**A privacy signal is honoured end to end, always.** Do Not Track and Global Privacy Control are
honoured on every app, and no option turns either off. When the visitor's browser sends a signal, nothing is stored for that
visitor (page views, outbound clicks, short-link clicks and QR scans alike) and the tracker the page
inlines sends nothing. Every request is still answered as usual. For Global Privacy Control only the
exact header value `1` counts, as the W3C specification defines it. The specification names United
States privacy law as its main motivation; how a deployment treats the signal is the operator's to
disclose. The signal takes precedence over any acceptance a visitor gives a consent banner for the
built-in analytics. One visitor's events within 30 minutes count as one session, on every road.

**The profile sets which fields an event stores, and the server enforces it.** `profile` takes
`audience-only` (the default) or `full`. What the tracker sends does not change what is stored: the
server drops the excluded fields before writing.

| Event             | `audience-only` stores                                                                                                    | `full` also stores                                                                       |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `page_view`       | path without its query string, referrer host, device, browser, operating system, language, a daily visitor identifier     | page title, full referrer URL, UTM values, screen size, the path's query string          |
| `outbound_click`  | destination origin and path, destination host, page path without its query string, device, browser, operating system      | the query strings of the destination and of the page path                                |
| `link_click`      | slug, target index, destination origin and path, device, browser, operating system, one identifier shared by all visitors | referrer URL, UTM values, the destination's query string, a daily per-visitor identifier |
| `qr_scan`         | as `link_click`                                                                                                           | as `link_click`                                                                          |
| `form_submission` | form name and id, one identifier shared by all submitters                                                                 | the submission id and a per-submitter identifier                                         |

The daily visitor identifier is derived from the visitor's address and browser together with a
secret the running instance draws at random for each day and keeps only in memory, so it rotates
every day and no other instance can produce the same one. A restart starts a new day's identifiers,
so a visitor who returns after a restart counts again that day. Under `audience-only` the address is
first shortened to its network (the first three bytes of an IPv4 address, the first 48 bits of an
IPv6 one), so the identifier is shared by everyone on that network using the same browser.

Switching to `audience-only` also strips the excluded fields from the events already stored, once,
the next time the app starts. Every row is kept, so totals, unique visitors per day and a link's
`maxClicks` count are unchanged; a link's past clicks can no longer be told apart by visitor.

`audience-only` keeps what counting an audience needs, which is the CNIL's stated objective for
audience-measurement tools: collect only what that measurement requires. Whether a deployment needs
its visitors' consent stays the operator's to assess and disclose.

**A declared `analytics` purpose holds the tracker back.** When the app declares `consent` with a
purpose whose id is `analytics`, the tracker sends nothing until the visitor accepts that purpose on
the consent banner, whatever the profile; GPC and DNT still win after an acceptance. Without that
purpose, the tracker runs as above and a `consent-choice` control is the visitor's way to object.

| Setup                                           | Tracker                                       | Banner                                               |
| ----------------------------------------------- | --------------------------------------------- | ---------------------------------------------------- |
| `audience-only` profile, no `analytics` purpose | Runs unless GPC, DNT or the visitor's opt-out | None for analytics; `consent-choice` is still needed |
| `full` profile, no `analytics` purpose          | The same, storing every field                 | None; the manual says consent may be required        |
| Any profile, with an `analytics` purpose        | Held until the visitor accepts                | Yes                                                  |

See `docs/user-stories/as-developer/pages/interactivity/consent-banner.md`.

### Acceptance Criteria

| Spec ID                         | Criterion                                                                                                                                                                                                | Status |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-ANALYTICS-CONFIG-001        | Analytics is enabled by default when analytics property exists                                                                                                                                           | ✅     |
| APP-ANALYTICS-CONFIG-002        | Analytics can be explicitly disabled with enabled: false                                                                                                                                                 | ✅     |
| APP-ANALYTICS-CONFIG-003        | Default retentionDays is 365 when not specified                                                                                                                                                          | ✅     |
| APP-ANALYTICS-CONFIG-004        | retentionDays rejects values below 1                                                                                                                                                                     | ✅     |
| APP-ANALYTICS-CONFIG-005        | retentionDays rejects values above 730                                                                                                                                                                   | ✅     |
| APP-ANALYTICS-CONFIG-006        | The tracker a page inlines carries no session window and no privacy flag, since both are the server's rules on every app                                                                                 | ✅     |
| APP-ANALYTICS-CONFIG-007        | Validation refuses `analytics.sessionTimeout`, saying a session is always 30 minutes                                                                                                                     | ✅     |
| APP-ANALYTICS-CONFIG-008        | Validation refuses `analytics.respectDoNotTrack` and `analytics.respectGlobalPrivacyControl`, saying either signal is never recorded                                                                     | ✅     |
| APP-ANALYTICS-CONFIG-009        | excludedPaths accepts glob patterns                                                                                                                                                                      | ✅     |
| APP-ANALYTICS-CONFIG-010        | The served tracker stops for a Do Not Track or Global Privacy Control browser, with no flag that could turn the check off                                                                                | ✅     |
| APP-ANALYTICS-CONFIG-011        | App starts successfully without analytics property                                                                                                                                                       | ✅     |
| APP-ANALYTICS-CONFIG-012        | Exactly the documented shapes decode (`true`, `false`, and the object form), and an `analytics.enabled` key is rejected                                                                                  | ✅     |
| APP-ANALYTICS-CONFIG-013        | The served tracker is the same on an app that leaves analytics at its defaults and on one that sets every option it still has                                                                            | ✅     |
| APP-ANALYTICS-CONFIG-014        | The tracker a page inlines sends nothing from a Do Not Track browser, on a page and on the not-found page, while an ordinary browser sends its page view                                                 | ✅     |
| APP-ANALYTICS-CONFIG-015        | The tracker a page inlines sends nothing from a Global Privacy Control browser, on a page and on the not-found page, while an ordinary browser sends its page view                                       | ✅     |
| APP-ANALYTICS-CONFIG-016        | Page views are stored under the audience-only profile when `profile` is left unset, in the shorthand and the object form alike, and every field is stored once `profile` is `full`                       | ✅     |
| APP-ANALYTICS-CONFIG-017        | Under either profile with no `analytics` purpose a first page view is sent with no banner, and with an `analytics` purpose declared no page view is sent until the visitor accepts, under either profile | ✅     |
| APP-ANALYTICS-CONFIG-018        | An excluded path written with a language prefix drops the tracker from that language only, and one written without a prefix drops it, and the page views posted for it, from every language              | ✅     |
| APP-ANALYTICS-CONFIG-019        | An excluded path written with several stars is judged at once on a long path, and still drops the events it matches                                                                                      | ✅     |
| APP-ANALYTICS-CONFIG-REGRESSION | Analytics configuration validates and app starts                                                                                                                                                         | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/analytics/index.ts`

---

## US-ANALYTICS-PAGE-ANALYTICS-002: Collect Page Views

**As a** static page visitor,
**I want to** have my page views tracked automatically, without cookies and with nothing stored in my browser,
**so that** the business admin gets traffic insights from what the server records: page path and title, referrer, UTM values, device, language and screen size, under server-computed visitor and session identifiers.

### API Request

```
POST /api/analytics/collect
Content-Type: application/json

{
  "p": "/about",
  "t": "About Us",
  "r": "https://google.com",
  "sw": 1920,
  "sh": 1080
}
```

### Response

```
204 No Content
```

### Payload Fields

| Field                        | Type   | Required | Max length | Description                                 |
| ---------------------------- | ------ | -------- | ---------- | ------------------------------------------- |
| `p`                          | string | Yes      | 2048       | Page path                                   |
| `t`                          | string | No       | 512        | Page title                                  |
| `r`                          | string | No       | 2048       | Referrer URL                                |
| `sw`                         | number | No       | —          | Screen width in pixels                      |
| `sh`                         | number | No       | —          | Screen height in pixels                     |
| `us`, `um`, `uc`, `ux`, `ut` | string | No       | 256 each   | UTM source, medium, campaign, content, term |

The endpoint takes anonymous traffic, so every field has a ceiling. A page view
with any value over its limit is refused with `400` and nothing is stored; the
limits refuse rather than truncate, so a stored value is always the value sent.

The endpoint is also limited per address: one address may record 120 page
views a minute. Past that, the beacon still answers `204` and nothing is
stored, so a visitor's page never shows an error. The figure leaves room for a
busy office or school behind one address, while bounding what one machine can
write. Outbound clicks have a budget of their own (see
`as-developer/links/on-page-click-tracking.md`). The limit is fixed by the
engine; no config key or variable changes it.

### Acceptance Criteria

| Spec ID                                     | Criterion                                                                                                                                                                                                                                | Status |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-ANALYTICS-COLLECT-001                   | POST /api/analytics/collect returns 204 No Content                                                                                                                                                                                       | ✅     |
| API-ANALYTICS-COLLECT-002                   | Tracking script is injected into pages when analytics enabled                                                                                                                                                                            | ✅     |
| API-ANALYTICS-COLLECT-003                   | Tracking script is NOT injected when analytics disabled                                                                                                                                                                                  | ✅     |
| API-ANALYTICS-COLLECT-004                   | A page view sets no cookie and stores a 64-character hexadecimal visitor identifier                                                                                                                                                      | ✅     |
| API-ANALYTICS-COLLECT-005                   | UA string is parsed for device type (desktop/mobile/tablet)                                                                                                                                                                              | ✅     |
| API-ANALYTICS-COLLECT-006                   | Browser name is extracted from UA string                                                                                                                                                                                                 | ✅     |
| API-ANALYTICS-COLLECT-007                   | OS name is extracted from UA string                                                                                                                                                                                                      | ✅     |
| API-ANALYTICS-COLLECT-008                   | Language is extracted from Accept-Language header                                                                                                                                                                                        | ✅     |
| API-ANALYTICS-COLLECT-009                   | Referrer domain is extracted from full referrer URL                                                                                                                                                                                      | ✅     |
| API-ANALYTICS-COLLECT-010                   | UTM parameters are captured from tracking payload                                                                                                                                                                                        | ✅     |
| API-ANALYTICS-COLLECT-011                   | Excluded paths are not tracked                                                                                                                                                                                                           | ✅     |
| API-ANALYTICS-COLLECT-012                   | A page view sent with Do Not Track is never recorded, on every app                                                                                                                                                                       | ✅     |
| API-ANALYTICS-COLLECT-013                   | Returns 400 when page path is missing                                                                                                                                                                                                    | ✅     |
| API-ANALYTICS-COLLECT-014                   | Returns 404 when analytics is not configured                                                                                                                                                                                             | ✅     |
| API-ANALYTICS-COLLECT-015                   | A page view whose path or referrer exceeds 2048 characters, title exceeds 512 or a UTM value exceeds 256 is refused with `400` and nothing is stored, while a page view at exactly those limits is recorded whole                        | ✅     |
| API-ANALYTICS-COLLECT-016                   | A visitor sending `DNT: 1` has nothing stored, with `analytics: true` and with the object form alike                                                                                                                                     | ✅     |
| API-ANALYTICS-COLLECT-017                   | A visitor sending `Sec-GPC: 1` has nothing stored, on every app; `Sec-GPC: 0` and no header are recorded                                                                                                                                 | ✅     |
| API-ANALYTICS-COLLECT-018                   | Under the audience-only profile, a page view is stored with its path stripped of the query string, the referrer as a host, and no UTM value, screen size or page title, while the full profile stores the same page view whole           | ✅     |
| API-ANALYTICS-COLLECT-019                   | On both profiles, a visitor keeps one identifier across page views of the same day, and a restart starts a new day of identifiers, so two instances of an app with the same name never share an identifier for the same visitor          | ✅     |
| API-ANALYTICS-COLLECT-020                   | Under the audience-only profile, several visitors on one network can count as one visitor, while the full profile keeps them apart                                                                                                       | ✅     |
| API-ANALYTICS-COLLECT-021                   | Page views, outbound clicks and short-link clicks count a session in the same 30-minute window on every app, so one visitor in one moment is one session across the three                                                                | ✅     |
| API-ANALYTICS-COLLECT-022                   | A prerendered page sends no beacon until the visitor opens it, while a page loaded normally sends its page view at once                                                                                                                  | ✅     |
| API-ANALYTICS-COLLECT-023                   | One address may record 120 page views a minute; past that the beacon still answers 204 and stores nothing, while another address keeps its own budget                                                                                    | ✅     |
| APP-ANALYTICS-COLLECT-PAGE-VIEWS-SQLITE-001 | `POST /api/analytics/collect` persists a page view to `system_analytics_events` under the SQLite engine, with promoted `visitor_hash`/`session_hash` columns and JSON `properties.path` / `referrerDomain` accessible via `json_extract` | ✅     |
| API-ANALYTICS-COLLECT-REGRESSION            | Page view collection works end-to-end                                                                                                                                                                                                    | ✅     |
| API-ANALYTICS-COLLECT-REGRESSION-2          | The public collect endpoint refuses over-long values and records values at the limit                                                                                                                                                     | ✅     |

### Implementation References

- **Tracking Script**: `src/infrastructure/analytics/tracking-script.ts`
- **Collection Route**: `src/presentation/api/analytics/routes.ts`

---

## US-ANALYTICS-PAGE-ANALYTICS-003: Query Analytics Overview

**As a** business admin,
**I want to** retrieve a summary of page analytics (views, visitors, sessions) over a time range,
**so that** I can understand my site's traffic trends.

### API Request

```
GET /api/analytics/overview?from=2025-01-01T00:00:00Z&to=2025-01-31T23:59:59Z&granularity=day
```

### Response

```json
{
  "summary": {
    "pageViews": 12500,
    "uniqueVisitors": 3200,
    "sessions": 4800,
    "avgSessionDuration": null,
    "bounceRate": null
  },
  "timeSeries": [
    { "period": "2025-01-01T00:00:00Z", "pageViews": 450, "uniqueVisitors": 120, "sessions": 180 },
    { "period": "2025-01-02T00:00:00Z", "pageViews": 380, "uniqueVisitors": 100, "sessions": 150 }
  ]
}
```

### Query Parameters

| Parameter     | Type   | Required | Default     | Description                                                                                       |
| ------------- | ------ | -------- | ----------- | ------------------------------------------------------------------------------------------------- |
| `from`        | string | Yes      | -           | Start date (ISO 8601)                                                                             |
| `to`          | string | Yes      | -           | End date (ISO 8601)                                                                               |
| `granularity` | string | No       | `day`       | Time bucket: hour, day, week, month                                                               |
| `event_type`  | string | No       | `page_view` | Which event population to aggregate. Defaults to page views, so an existing caller is unaffected. |
| `event_name`  | string | No       | -           | Narrows to one named event within that population — e.g. a single link's slug.                    |

### Acceptance Criteria

| Spec ID                                      | Criterion                                                                                                                                                                                                                                | Status |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-ANALYTICS-OVERVIEW-001                   | Returns 200 with summary and time series data                                                                                                                                                                                            | ✅     |
| API-ANALYTICS-OVERVIEW-002                   | Returns 401 when user is not authenticated (before admin check)                                                                                                                                                                          | ✅     |
| API-ANALYTICS-OVERVIEW-003                   | Summary includes pageViews, uniqueVisitors, sessions                                                                                                                                                                                     | ✅     |
| API-ANALYTICS-OVERVIEW-004                   | Time series respects granularity=hour                                                                                                                                                                                                    | ✅     |
| API-ANALYTICS-OVERVIEW-005                   | Time series respects granularity=day                                                                                                                                                                                                     | ✅     |
| API-ANALYTICS-OVERVIEW-006                   | Time series respects granularity=week                                                                                                                                                                                                    | ✅     |
| API-ANALYTICS-OVERVIEW-007                   | Time series respects granularity=month                                                                                                                                                                                                   | ✅     |
| API-ANALYTICS-OVERVIEW-008                   | Returns 400 when from parameter is missing                                                                                                                                                                                               | ✅     |
| API-ANALYTICS-OVERVIEW-009                   | Returns 400 when to parameter is missing                                                                                                                                                                                                 | ✅     |
| API-ANALYTICS-OVERVIEW-010                   | Returns empty data for periods with no traffic                                                                                                                                                                                           | ✅     |
| APP-ANALYTICS-OVERVIEW-TIMESERIES-SQLITE-001 | `GET /api/analytics/overview` returns daily time-series buckets (via `date(timestamp/1000,'unixepoch')`) under the SQLite engine, with the same `summary`/`timeSeries` totals as the Postgres `date_trunc('day', timestamp)` aggregation | ✅     |
| API-ANALYTICS-OVERVIEW-REGRESSION            | Analytics overview query works end-to-end                                                                                                                                                                                                | ✅     |
| API-ANALYTICS-OVERVIEW-012                   | Returns 404 when user is authenticated but not admin (S1 anti-enumeration)                                                                                                                                                               | ✅     |
| API-ANALYTICS-OVERVIEW-013                   | With `granularity=day`, the time series carries one point for every UTC day of the window, in order, with zeros on days without traffic; a window holding no event still returns an empty series                                         | ✅     |
| API-ANALYTICS-OVERVIEW-014                   | Under the default `audience-only` profile, `granularity=hour` is refused with a 400 whose field error names `granularity`; `day`, `week`, `month` and a request naming no granularity are answered                                       | ✅     |
| API-ANALYTICS-OVERVIEW-015                   | Under the default `audience-only` profile, every summary and series figure is rounded: a non-zero count below 10 reads 10, any other count reads the nearest 10, and 0 stays 0                                                           | ✅     |
| API-ANALYTICS-OVERVIEW-016                   | Under `profile: full`, the overview answers the stored figures and an hourly series                                                                                                                                                      | ✅     |
| API-ANALYTICS-OVERVIEW-017                   | A range whose `to` is a date counts that whole day, in UTC as `from` is read, while a `to` with a time still ends at that time                                                                                                           | ✅     |

### Implementation References

- **Route**: `src/presentation/api/analytics/routes.ts`

---

## US-ANALYTICS-PAGE-ANALYTICS-004: Query Top Pages

**As a** business admin,
**I want to** see which pages get the most traffic,
**so that** I can optimize my most popular content.

### API Request

```
GET /api/analytics/pages?from=2025-01-01T00:00:00Z&to=2025-01-31T23:59:59Z
```

### Response

```json
{
  "pages": [
    {
      "path": "/",
      "title": "Home",
      "pageViews": 5200,
      "uniqueVisitors": 1800,
      "avgTimeOnPage": null
    },
    {
      "path": "/pricing",
      "title": "Pricing",
      "pageViews": 3100,
      "uniqueVisitors": 1200,
      "avgTimeOnPage": null
    },
    {
      "path": "/about",
      "title": "About Us",
      "pageViews": 1500,
      "uniqueVisitors": 800,
      "avgTimeOnPage": null
    }
  ],
  "total": 3
}
```

### Acceptance Criteria

| Spec ID                                  | Criterion                                                                                                                                                                                                             | Status |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-ANALYTICS-PAGES-001                  | Returns 200 with pages ranked by page views                                                                                                                                                                           | ✅     |
| API-ANALYTICS-PAGES-002                  | Returns 401 when user is not authenticated (before admin check)                                                                                                                                                       | ✅     |
| API-ANALYTICS-PAGES-003                  | Each page includes path, pageViews, uniqueVisitors                                                                                                                                                                    | ✅     |
| API-ANALYTICS-PAGES-004                  | Pages are sorted by pageViews descending                                                                                                                                                                              | ✅     |
| API-ANALYTICS-PAGES-005                  | Returns 400 when from parameter is missing                                                                                                                                                                            | ✅     |
| API-ANALYTICS-PAGES-006                  | Returns empty array when no page views exist                                                                                                                                                                          | ✅     |
| API-ANALYTICS-PAGES-007                  | Supports filtering by date range                                                                                                                                                                                      | ✅     |
| APP-ANALYTICS-QUERY-TOP-PAGES-SQLITE-001 | `GET /api/analytics/pages` ranks pages by view count DESC under the SQLite engine, producing the same `{ path, pageViews, uniqueVisitors }` shape (via `json_extract` + `GROUP BY`) as the Postgres JSONB aggregation | ✅     |
| API-ANALYTICS-PAGES-REGRESSION           | Top pages query works end-to-end                                                                                                                                                                                      | ✅     |
| API-ANALYTICS-PAGES-009                  | Returns 404 when user is authenticated but not admin (S1 anti-enumeration)                                                                                                                                            | ✅     |
| API-ANALYTICS-PAGES-010                  | Under the default `audience-only` profile, each page's `pageViews` and `uniqueVisitors` are rounded to the tens, while `total`, the number of pages listed, stays exact                                               | ✅     |

### Implementation References

- **Route**: `src/presentation/api/analytics/routes.ts`

---

## US-ANALYTICS-PAGE-ANALYTICS-005: Query Traffic Sources

**As a** business admin,
**I want to** see where my traffic comes from (referrers, UTM campaigns),
**so that** I can evaluate my marketing efforts.

### API Request (Referrers)

```
GET /api/analytics/referrers?from=2025-01-01T00:00:00Z&to=2025-01-31T23:59:59Z
```

### Response (Referrers)

```json
{
  "referrers": [
    { "domain": "google.com", "pageViews": 3500, "uniqueVisitors": 1200 },
    { "domain": "twitter.com", "pageViews": 1800, "uniqueVisitors": 900 },
    { "domain": null, "pageViews": 5000, "uniqueVisitors": 2000 }
  ],
  "total": 3
}
```

### API Request (Campaigns)

```
GET /api/analytics/campaigns?from=2025-01-01T00:00:00Z&to=2025-01-31T23:59:59Z
```

### Response (Campaigns)

```json
{
  "campaigns": [
    {
      "source": "google",
      "medium": "cpc",
      "campaign": "spring-sale",
      "pageViews": 2500,
      "uniqueVisitors": 800
    },
    {
      "source": "newsletter",
      "medium": "email",
      "campaign": "weekly-digest",
      "pageViews": 1200,
      "uniqueVisitors": 600
    }
  ],
  "total": 2
}
```

### Acceptance Criteria

| Spec ID                                  | Criterion                                                                                                                                                                                                                                               | Status |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-ANALYTICS-SOURCES-001                | GET /api/analytics/referrers returns top referrer domains                                                                                                                                                                                               | ✅     |
| API-ANALYTICS-SOURCES-002                | Returns 401 when user is not authenticated (referrers, before admin)                                                                                                                                                                                    | ✅     |
| API-ANALYTICS-SOURCES-003                | Referrers include null domain for direct traffic                                                                                                                                                                                                        | ✅     |
| API-ANALYTICS-SOURCES-004                | Referrers are sorted by pageViews descending                                                                                                                                                                                                            | ✅     |
| API-ANALYTICS-SOURCES-005                | GET /api/analytics/campaigns returns UTM campaign breakdown                                                                                                                                                                                             | ✅     |
| API-ANALYTICS-SOURCES-006                | Returns 401 when user is not authenticated (campaigns, before admin)                                                                                                                                                                                    | ✅     |
| API-ANALYTICS-SOURCES-007                | Campaigns include source, medium, campaign fields                                                                                                                                                                                                       | ✅     |
| API-ANALYTICS-SOURCES-008                | Returns 400 when from parameter is missing                                                                                                                                                                                                              | ✅     |
| API-ANALYTICS-SOURCES-009                | Returns empty array when no referrer data exists                                                                                                                                                                                                        | ✅     |
| APP-ANALYTICS-TRAFFIC-SOURCES-SQLITE-001 | `GET /api/analytics/referrers` and `GET /api/analytics/campaigns` rank referrer domains and UTM campaigns DESC by visits under the SQLite engine, producing the same `{ domain, visits }` and `{ source, medium, campaign, visits }` shapes as Postgres | ✅     |
| API-ANALYTICS-SOURCES-REGRESSION         | Traffic sources query works end-to-end                                                                                                                                                                                                                  | ✅     |
| API-ANALYTICS-SOURCES-011                | Returns 404 when user is authenticated but not admin (S1 anti-enumeration)                                                                                                                                                                              | ✅     |
| API-ANALYTICS-SOURCES-012                | Under the default `audience-only` profile, each referrer's and each campaign's `pageViews` and `uniqueVisitors` are rounded to the tens, while `total`, the number of entries listed, stays exact                                                       | ✅     |

### Implementation References

- **Route**: `src/presentation/api/analytics/routes.ts`

---

## US-ANALYTICS-PAGE-ANALYTICS-006: Query Device Breakdown

**As a** business admin,
**I want to** see device, browser, and OS breakdown of my visitors,
**so that** I can ensure my site works well for my audience.

### API Request

```
GET /api/analytics/devices?from=2025-01-01T00:00:00Z&to=2025-01-31T23:59:59Z
```

### Response

```json
{
  "deviceTypes": [
    { "name": "desktop", "count": 7500, "percentage": 60 },
    { "name": "mobile", "count": 4000, "percentage": 32 },
    { "name": "tablet", "count": 1000, "percentage": 8 }
  ],
  "browsers": [
    { "name": "Chrome", "count": 6000, "percentage": 48 },
    { "name": "Safari", "count": 3500, "percentage": 28 },
    { "name": "Firefox", "count": 2000, "percentage": 16 },
    { "name": "Edge", "count": 1000, "percentage": 8 }
  ],
  "operatingSystems": [
    { "name": "Windows", "count": 5000, "percentage": 40 },
    { "name": "macOS", "count": 3500, "percentage": 28 },
    { "name": "iOS", "count": 2500, "percentage": 20 },
    { "name": "Android", "count": 1500, "percentage": 12 }
  ]
}
```

### Acceptance Criteria

| Spec ID                                   | Criterion                                                                                                                                                                                                                                                      | Status |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-ANALYTICS-DEVICES-001                 | Returns 200 with device type breakdown                                                                                                                                                                                                                         | ✅     |
| API-ANALYTICS-DEVICES-002                 | Returns 401 when user is not authenticated (before admin check)                                                                                                                                                                                                | ✅     |
| API-ANALYTICS-DEVICES-003                 | Device types include desktop, mobile, tablet                                                                                                                                                                                                                   | ✅     |
| API-ANALYTICS-DEVICES-004                 | Returns browser name breakdown                                                                                                                                                                                                                                 | ✅     |
| API-ANALYTICS-DEVICES-005                 | Returns OS name breakdown                                                                                                                                                                                                                                      | ✅     |
| API-ANALYTICS-DEVICES-006                 | Each breakdown includes percentage calculation                                                                                                                                                                                                                 | ✅     |
| API-ANALYTICS-DEVICES-007                 | Returns 400 when from parameter is missing                                                                                                                                                                                                                     | ✅     |
| API-ANALYTICS-DEVICES-008                 | Returns empty breakdowns when no data exists                                                                                                                                                                                                                   | ✅     |
| APP-ANALYTICS-DEVICE-BREAKDOWN-SQLITE-001 | `GET /api/analytics/devices` returns `deviceTypes` and `browsers` arrays ranked DESC by visits under the SQLite engine, with the same grouping semantics (`json_extract(properties,'$.deviceType')` / `'$.browserName'`) as the Postgres `properties->>` query | ✅     |
| API-ANALYTICS-DEVICES-REGRESSION          | Device breakdown query works end-to-end                                                                                                                                                                                                                        | ✅     |
| API-ANALYTICS-DEVICES-010                 | Returns 404 when user is authenticated but not admin (S1 anti-enumeration)                                                                                                                                                                                     | ✅     |
| API-ANALYTICS-DEVICES-011                 | Under the default `audience-only` profile, every breakdown `count` is rounded to the tens and each `percentage` is the share of its rounded count in the sum of the breakdown's rounded counts                                                                 | ✅     |

### Implementation References

- **Route**: `src/presentation/api/analytics/routes.ts`

---

## US-ANALYTICS-PAGE-ANALYTICS-007: Analytics Data Retention

**As a** business admin,
**I want to** have analytics data automatically purged after the configured retention period,
**so that** storage doesn't grow unbounded and privacy is maintained.

### Configuration

```yaml
analytics:
  retentionDays: 365 # Purge data older than 365 days
```

### When the purge runs

Expired events are deleted by a daily sweep at 03:20 in `SOVRIUM_TIMEZONE`
(UTC when unset), like the engine's other retention sweeps. A visitor's page
view, a page request and a restart delete nothing: a public request never
pays for a delete over the whole events table. An event can therefore outlive
its window by up to a day. Tests run the same sweep on demand through
`POST /api/internal/analytics/retention-due`, which answers `404` unless the
caller sends the internal scheduler token.

### Acceptance Criteria

| Spec ID                            | Criterion                                                                                                                                                                               | Status |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-ANALYTICS-RETENTION-001        | The daily retention sweep deletes the events older than retentionDays                                                                                                                   | ✅     |
| APP-ANALYTICS-RETENTION-002        | The sweep follows the configured retentionDays value                                                                                                                                    | ✅     |
| APP-ANALYTICS-RETENTION-003        | The sweep keeps every event inside the retention period                                                                                                                                 | ✅     |
| APP-ANALYTICS-RETENTION-004        | The sweep succeeds and deletes nothing when no event has expired                                                                                                                        | ✅     |
| APP-ANALYTICS-RETENTION-005        | Without retentionDays, the sweep keeps events 365 days                                                                                                                                  | ✅     |
| APP-ANALYTICS-RETENTION-006        | The fields the audience-only profile excludes are stripped from events already stored, once at start, keeping every row                                                                 | ✅     |
| APP-ANALYTICS-RETENTION-007        | A restart on an unchanged audience-only profile runs no sweep over the stored events, while the first start after switching back to it minimises every row again before the app answers | ✅     |
| APP-ANALYTICS-RETENTION-008        | A page view, a page request or a restart deletes nothing; an expired event stays until the daily sweep runs                                                                             | ✅     |
| APP-ANALYTICS-RETENTION-009        | The on-demand sweep trigger answers 404 and deletes nothing without the scheduler token                                                                                                 | ✅     |
| APP-ANALYTICS-RETENTION-REGRESSION | Data retention purge works correctly                                                                                                                                                    | ✅     |

### Implementation References

- **Use Case**: `src/application/use-cases/analytics/`

---

## Reports under the `audience-only` profile

`analytics.profile` decides what is stored (US-ANALYTICS-PAGE-ANALYTICS-001). It also decides what the
reports answer, because a stored figure read back exactly can single out one visit: two exact totals over
two windows that differ by an hour subtract down to whoever came in that hour.

Under `audience-only`, the default:

- **Every count a report answers is rounded by one rule.** 0 stays 0; a count from 1 to 9 reads 10; any
  other count reads the nearest 10, a half rounding up (15 reads 20). The rule covers the overview summary
  and every series point, each page, referrer and campaign, each device, browser and operating-system
  entry, each target of a link's split and its total, and the clicks column of the links catalogue.
- **Each figure is rounded on its own.** A summary is not the sum of its rounded series points, and
  unique visitors were never additive across days anyway.
- **Shares come from the rounded counts.** A breakdown's `percentage` is its rounded count over the sum of
  the breakdown's rounded counts, and a link split's `total` is the sum of its rounded target counts, so the
  shares add up to 100 and no share lets a reader recover a stored count.
- **The number of rows a report lists stays exact.** `total` on pages, referrers and campaigns counts
  entries of the report, not people.
- **The finest series is a day.** `granularity=hour` is answered 400 with a field error naming
  `granularity`, rather than quietly answering a day series the caller would read as hours. A request that
  names no granularity is answered by day.
- **Only custom events are listed one by one.** `GET /api/analytics/events` lists `track` events, with
  `visitor_hash` and `session_hash` answered as `null`, and answers 404 for any other event type, alone or with any other filter (US-ANALYTICS-INSPECT-EVENTS).
- **Ranking is unchanged.** Entries are ranked by their stored counts, so two entries that both read 10
  keep the order their stored counts give them.

A link's `maxClicks` budget is counted on the stored clicks; the budget is enforced, never
displayed.

Under `full`, every report answers the stored figures and an hourly series:
an operator who chose `full` chose to keep the detail, and has already said so in what the app publishes.

| Criterion                                                | Spec ID                            |
| -------------------------------------------------------- | ---------------------------------- |
| An hourly series is refused under `audience-only`        | `API-ANALYTICS-OVERVIEW-014`       |
| Overview figures are rounded                             | `API-ANALYTICS-OVERVIEW-015`       |
| `full` answers stored figures and hours                  | `API-ANALYTICS-OVERVIEW-016`       |
| Top-page figures are rounded, the page count is exact    | `API-ANALYTICS-PAGES-010`          |
| Referrer and campaign figures are rounded                | `API-ANALYTICS-SOURCES-012`        |
| Breakdown counts are rounded, shares from rounded counts | `API-ANALYTICS-DEVICES-011`        |
| Only custom events are listed one by one                 | `API-ANALYTICS-INSPECT-EVENTS-004` |
| Any other event type is answered 404                     | `API-ANALYTICS-INSPECT-EVENTS-005` |
| Custom events carry no visitor or session identifier     | `API-ANALYTICS-INSPECT-EVENTS-007` |
| A link split's counts, total and shares are rounded      | `ADMIN-LINKS-VARIANTS-007`         |
| The links catalogue's clicks are rounded                 | `ADMIN-LINKS-CATALOG-013`          |
| The MCP server offers no analytics-events tool           | `APP-AI-MCP-INTERNALS-035`         |

## Regression Tests

| Spec ID                              | Workflow                                         | Status |
| ------------------------------------ | ------------------------------------------------ | ------ |
| `APP-ANALYTICS-CONFIG-REGRESSION`    | Analytics configuration validates and app starts | ✅     |
| `API-ANALYTICS-COLLECT-REGRESSION`   | Page view collection works end-to-end            | ⏳     |
| `API-ANALYTICS-OVERVIEW-REGRESSION`  | Analytics overview query works end-to-end        | ⏳     |
| `API-ANALYTICS-PAGES-REGRESSION`     | Top pages query works end-to-end                 | ⏳     |
| `API-ANALYTICS-SOURCES-REGRESSION`   | Traffic sources query works end-to-end           | ⏳     |
| `API-ANALYTICS-DEVICES-REGRESSION`   | Device breakdown query works end-to-end          | ⏳     |
| `APP-ANALYTICS-RETENTION-REGRESSION` | Data retention purge works correctly             | ⏳     |

---

## The readers are parameterised by event population

Six readers — `getSummary`, `getTimeSeries`, `getTopPages`, `getTopReferrers`, `getDevices` and
`getCampaigns` — share one where-clause, **parameterised by event type and
defaulting to `page_view`**, so a caller that names no type reads page views.

That one parameter is what lets another event population be read through the reports that already exist
rather than through reports built beside them. The first consumer is
[link click tracking](../../as-developer/links/click-events.md), which records `link_click`,
`qr_scan` and `outbound_click` events on this same table and reads them back with
`?event_type=link_click[&event_name={slug}]`.

**Two properties this relies on, worth naming because breaking either is silent:**

- **The default keeps page views isolated.** An unfiltered call still aggregates page views only, so a
  click event can never inflate a page-view figure. An unpinned clause would blend two populations and
  move every historical number at once.
- **Property keys are shared across event types.** A click event carries `utmSource`, `deviceType` and
  `referrerDomain` under the same names a page view uses, so the aggregations need no per-type mapping
  layer. A future event type inventing its own key names would silently return empty breakdowns rather
  than failing.

`GET /api/analytics/events` already accepted `event_type`; it gains `event_name` for the same reason.

### Where this is verified

Deliberately given no acceptance criteria of its own. The behaviour is exercised where its first
consumer lives, in `specs/links/click-events.spec.ts`:

| Criterion                                                         | Spec ID                      |
| ----------------------------------------------------------------- | ---------------------------- |
| An unfiltered read still aggregates page views only               | `APP-LINKS-CLICK-EVENTS-007` |
| `?event_type=` selects a different population                     | `APP-LINKS-CLICK-EVENTS-008` |
| `?event_name=` narrows within a population                        | `APP-LINKS-CLICK-EVENTS-009` |
| An unrecognised `event_type` returns empty rather than unfiltered | `APP-LINKS-CLICK-EVENTS-012` |

Restating them here as a second set of IDs would give two places to update and one to forget — the
same duplication this parameterisation exists to avoid.

## Coverage Summary

| User Story           | Title                  | Spec Count            | Status   |
| -------------------- | ---------------------- | --------------------- | -------- |
| US-API-ANALYTICS-001 | Configure Analytics    | 11 + 1 regression     | Complete |
| US-API-ANALYTICS-002 | Collect Page Views     | 14 + 1 regression     | Complete |
| US-API-ANALYTICS-003 | Query Overview         | 11 + 1 regression     | Complete |
| US-API-ANALYTICS-004 | Query Top Pages        | 8 + 1 regression      | Complete |
| US-API-ANALYTICS-005 | Query Traffic Sources  | 10 + 1 regression     | Complete |
| US-API-ANALYTICS-006 | Query Device Breakdown | 9 + 1 regression      | Complete |
| US-API-ANALYTICS-007 | Data Retention         | 5 + 1 regression      | Complete |
| **Total**            |                        | **68 + 7 regression** |          |
