# Analytics

> Built-in, self-hosted analytics: page views, sessions, referrers, UTM campaigns and devices on one event model, with no cookie and no outside service.

Use when the person asks: "how many people visit my site", "add visitor statistics", "keep visit data for a year only", "don't count the admin pages in the stats".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
analytics:
  retentionDays: 365 # older events are purged automatically
  excludedPaths: [/admin/*, /api/*] # paths that record no event
  profile: audience-only # the default; full stores every field
```

<!-- sovrium:options BuiltInAnalytics -->

## Constraints

- `analytics: true` turns it on with every default. `analytics: false`, or no key, mounts no endpoint and adds no script.
- The object form changes single settings and keeps the defaults for the rest.
- A small script (about 1 KB) sends each page view to `POST /api/analytics/collect`, and an outbound click to `POST /api/analytics/click`.
- `retentionDays` takes 1 to 730. Older events are deleted once a day, at 03:20 in `SOVRIUM_TIMEZONE` (UTC when unset), so an event can stay up to a day past its window.
- `excludedPaths`: `*` stands for any run of characters, `/` included. `/admin/*` excludes everything beneath `/admin`.
- `profile: audience-only` keeps only what counting an audience needs, dropping the rest on the server. `profile: full` stores every field. What each keeps: **Analytics Privacy and Opt-Out**.
- Moving from `full` to `audience-only` strips the extra fields from every stored event at the next start, before the app answers. No row is deleted. The same sweep runs on the first start of a database with no recorded profile, and after restoring a backup taken under `full`.
- Whether visitors must consent first is yours to assess: **Analytics Privacy and Opt-Out**.
- The events, and the reports over them: **Analytics Events and Reports**. The console reads them at `/_admin/analytics`, and shows what serving the audience consumed at `/_admin/footprint`.

## Constraints on the collect endpoint

- It is public, so its fields are capped. A path or referrer over 2048 characters, a title over 512 or a UTM value over 256 refuses the whole page view with `400`. Values at the limit are kept whole.
- One address can record 120 page views and 120 outbound clicks a minute. Past that, the beacon still answers `204` and nothing is stored, so the visitor's page shows no error.

## Prove it live

Open a page in a browser, then `curl -H 'Cookie: <admin session>' http://localhost:3000/api/analytics/overview` counts one more page view; `/_admin/analytics` shows it.
