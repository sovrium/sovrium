# Analytics

> Built-in, self-hosted analytics: page views, sessions, referrers, UTM campaigns and device breakdowns on one unified event model, with no cookies and no external services.

`analytics: true` turns on Sovrium's built-in analytics: page views, sessions, referrers, campaigns and devices, stored on your server, with no cookie and no outside service.

```yaml
name: my-app
analytics: true
```

A small script (about 1 KB) sends each page view to `POST /api/analytics/collect`. `analytics: false`, or leaving it out, mounts no endpoint and adds no script. Whether visitors must consent first is yours to assess; see **What is stored** below.

## Configuration

The object form changes single settings and keeps the defaults for the rest:

```yaml
name: my-app
analytics:
  retentionDays: 365 # older events are purged automatically
  excludedPaths:
    - /admin/*
    - /api/*
  profile: audience-only # the default
```

<!-- sovrium:options BuiltInAnalytics -->

`profile: audience-only` keeps only what counting an audience needs, dropping the rest on the server. `profile: full` stores every field. Both are listed under **What is stored**.

:::details What switching to `audience-only` does to stored events

Moving from `full` to `audience-only` strips the extra fields from every stored event at the next start, before the app answers. No row is deleted. The same sweep runs on the first start of a database with no recorded profile, and again after restoring a backup taken under `full`.

:::

## Event types

Every event goes to one store, `system.analytics_events`, with an `event_type` and an `event_name`.

| Event type        | `event_name`                       | `properties` payload                                                                                                                                                        |
| ----------------- | ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `page_view`       | The page path, as stored in `path` | `path`, `referrerDomain`, `deviceType`, `browserName`, `osName`, `language`; on `full` also `title`, `referrerUrl`, `utm*`, `screen*`.                                      |
| `track`           | The custom event name              | Arbitrary key-value metadata from an automation action or the tracking API.                                                                                                 |
| `link_click`      | The link slug                      | `slug`, the `destination` (origin and path), `targetIndex` and the device keys; on `full` the whole destination, `referrerUrl` and `utm*`.                                  |
| `qr_scan`         | The link slug                      | A short link reached by scanning its QR code, counted apart from the same link pasted into a message.                                                                       |
| `outbound_click`  | The destination's host name        | `href`, `hostname`, `pagePath` and the device keys; `href` and `pagePath` without their query strings, whole on `full`. Sent when a visitor follows a link to another site. |
| `form_submission` | The form's name                    | `formName`, `formId`; on `full` also `submissionId`.                                                                                                                        |

A page view stored by an older version may have no `event_name`.

## Querying analytics

| Endpoint                       | Returns                                                              |
| ------------------------------ | -------------------------------------------------------------------- |
| `POST /api/analytics/collect`  | Public ingest endpoint hit by the tracking script.                   |
| `POST /api/analytics/click`    | Public ingest for an outbound click, hit by the same script.         |
| `GET /api/analytics/overview`  | Totals plus a bucketed daily time series.                            |
| `GET /api/analytics/pages`     | Top pages by view count.                                             |
| `GET /api/analytics/referrers` | Referrer and UTM-campaign breakdown.                                 |
| `GET /api/analytics/devices`   | Device-type and browser breakdown.                                   |
| `GET /api/analytics/campaigns` | UTM campaign analysis.                                               |
| `GET /api/analytics/targets`   | How one short link's clicks split across the targets it resolved to. |
| `GET /api/analytics/events`    | **Admin-only** raw event inspection (paginated, filterable).         |

The reports take `event_type` and `event_name` (default `page_view`), so `?event_type=link_click&event_name=spring-promo` reports one short link in the same series and breakdowns. A `to` given as a date includes that whole day, in UTC.

The read endpoints answer admin-equivalent roles only. No session gets `401`, any other role `404`. The operator console reads them at `/_admin/analytics`, and shows what serving the audience consumed at `/_admin/footprint`.

```text
GET /api/analytics/events?event_type=track&limit=50&offset=0&from=2026-01-01&to=2026-04-15
```

| Parameter     | Description                               |
| ------------- | ----------------------------------------- |
| `event_type`  | Filter by type (`page_view`, `track`, …). |
| `event_name`  | Exact-match event name.                   |
| `from` / `to` | ISO 8601 date range (inclusive).          |
| `limit`       | Max results (default `50`, max `1000`).   |
| `offset`      | Pagination offset (default `0`).          |

:::details What `audience-only` changes in the reports

- Counts are rounded: 1 to 9 reads 10, others the nearest 10, and 0 stays 0. Shares use the rounded counts.
- The finest series is a day; `granularity=hour` is refused.
- `GET /api/analytics/events` lists custom events only, without visitor or session identifiers, and answers `404` for any other type. The MCP server has no analytics-events tool.

:::

:::details When a page view is refused

The collect endpoint is public, so its fields are capped. A path or referrer over 2048 characters, a title over 512 or a UTM value over 256 refuses the whole page view with `400`. Values at the limit are kept whole.

One address can record 120 page views and 120 outbound clicks a minute. Past that, the beacon still answers `204` and nothing is stored, so the visitor's page shows no error.

:::

## What is stored

- **No cookie, and no browser storage** by the tracker. A prerendered page sends nothing until it is opened. Only the visitor's own opt-out choice is stored in the browser.
- **Under `audience-only`** (the default): a page view keeps its path without query string, the referring host, device type, browser, operating system and language. An outbound click keeps where it went and from which page, without query strings. A short-link click or QR scan keeps the slug, its target, the destination without query string and the device. A form submission keeps the form's name and id. Short-link, QR and form events share one visitor identifier.
- **Under `full`**: also the page title, the full referrer, UTM values, screen size, full URLs with query strings, the submission id, and a per-visitor identifier on short-link, QR and form events.
- **Identifiers** are computed by the server and rotate daily. A restart starts new ones, so a visitor seen across it counts twice that day.
- **Do Not Track and Global Privacy Control** (`DNT: 1`, `Sec-GPC: 1`) are always honoured: nothing from that browser is stored, though a form submission is still saved. They do not stop an automation's `track` events.
- **Erasing an account** under `full` also deletes the form-submission events of that person's submissions.
- **All data is local.** Events older than `retentionDays` are deleted once a day, at 03:20 in `SOVRIUM_TIMEZONE` (UTC when unset), so an event can stay up to a day past its window.

Setting no cookie does not settle consent: European rules also cover a script that makes the browser send visit information. Whether your deployment needs consent first is yours to assess, against the list above. To hold the tracker until a visitor accepts, declare a purpose with the id `analytics` under `consent`; see **Visitor consent**.

## Letting visitors opt out

Place a `consent-choice` on your privacy page. Once a visitor turns it off, the tracker sends nothing.

```yaml
pages:
  - name: privacy
    path: /privacy
    components:
      - type: consent-choice
        purpose: analytics
```

The choice is stored in the visitor's browser under `sovrium.consent`, with no identifier, and the server keeps no record. With an `analytics` purpose under `consent`, the control starts off instead.

:::details What the opt-out does not reach

Short-link redirects and QR scans are answered by the server, which cannot read the visitor's choice, so they are still recorded. Under `audience-only` they carry no per-visitor identifier.

:::

## Related reading

- **Set up analytics and visitor consent**: choosing a profile, a control and what your notice must cover.
- **Admin Dashboard**: the operator read API across the platform.
- **Activity Monitoring**: the audit trail of user and admin actions.
- **Short Links**: the `link_click` and `qr_scan` events and the links that emit them.
- **Automations Overview**: emitting a custom `track` event from an automation action.
- **Ecoconception**: data retention and environmental footprint.
- **Database Infrastructure**: the SQLite and PostgreSQL parity behind the events table.
