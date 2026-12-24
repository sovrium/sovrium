# Analytics Events and Reports

> The analytics event types stored in one table, and the admin reports over them: overview, top pages, referrers, devices, campaigns, link targets and the raw event log.

Use when the person asks: "which pages are most visited", "where do my visitors come from", "how many clicks did my spring promo link get", "list the custom events from last month".

## Operation

No operation ships for this yet: these are reads over HTTP with an admin session, once `analytics` is on.

```bash
curl -H 'Cookie: <admin session>' 'http://localhost:3000/api/analytics/events?event_type=track&limit=50&from=2026-01-01&to=2026-04-15'
```

## Constraints on events

- Every event goes to `system.analytics_events`, with an `event_type`, an `event_name` and its keys in `properties`. A page view stored by an older version may have no `event_name`.
- `page_view`, named by its path: `path`, `referrerDomain`, `deviceType`, `browserName`, `osName`, `language`; on `full` also `title`, `referrerUrl`, `utm*`, `screen*`.
- `track`, named as you choose: arbitrary key-value metadata from an automation action (see **Automations Overview**) or the tracking API.
- `link_click`, named by the link slug: `slug`, the `destination` (origin and path), `targetIndex` and the device keys; on `full` the whole destination, `referrerUrl` and `utm*`.
- `qr_scan`, named by the link slug: a short link reached by its QR code, counted apart from the same link pasted into a message. The links that emit both: **Short Links**.
- `outbound_click`, named by the destination's host: `href`, `hostname`, `pagePath` and the device keys; `href` and `pagePath` without their query strings, whole on `full`.
- `form_submission`, named by the form: `formName`, `formId`; on `full` also `submissionId`.

## Constraints on reports

- `GET /api/analytics/overview` (totals and a daily series), `/pages` (top pages), `/referrers` (referrers and UTM campaigns), `/devices` (device type and browser), `/campaigns` (UTM campaigns), `/targets` (one short link's clicks per target), `/events` (raw events).
- Reports take `event_type` and `event_name` (default `page_view`): `?event_type=link_click&event_name=spring-promo` reports one short link.
- A `to` given as a date includes that whole day, in UTC.
- Admin-equivalent roles only: no session gets `401`, any other role `404`.
- `/events` takes `event_type`, `event_name` (exact match), `from` / `to` (ISO 8601, inclusive), `limit` (default `50`, max `1000`) and `offset` (default `0`). `event_type` and `event_name` hold 256 characters each; longer answers `400` naming it.
- Under `audience-only`: counts are rounded (1 to 9 reads 10, others the nearest 10, 0 stays 0; shares use the rounded counts); `granularity=hour` is refused; `/events` lists custom events only, without visitor or session identifiers, and answers `404` for any other type. The MCP server has no analytics-events tool.

## Prove it live

Click a short link `spring-promo`, then `GET /api/analytics/overview?event_type=link_click&event_name=spring-promo` counts it.
