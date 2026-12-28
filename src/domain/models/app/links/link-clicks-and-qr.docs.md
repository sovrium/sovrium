# Link Clicks, QR Codes and A/B Splits

> Print a short link's QR code, split its visitors between two destinations, read its clicks in the console, and make links at runtime.

Use when the person asks: "a QR code for the poster", "how many people clicked the link this month", "send half the visitors to the new pricing page", "make a campaign link without a deploy".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
links:
  - slug: pricing-test
    title: Pricing page A/B
    targets:
      - to: https://example.com/pricing-a
        weight: 3 # three visitors to A for every one to B
      - to: https://example.com/pricing-b # no weight counts as 1
```

## Constraints on splits and QR codes

- Each click records the target it went to, so the console reports each variant. A link takes `to` or `targets`, never both.
- Every link has a print-ready QR code at `/l/{slug}.svg`, drawn by the app. Fetching it is not a click; a scan is, counted apart from other clicks. A disabled or expired link's code answers `410`.
- The code encodes `BASE_URL`, else the server's own address. A server listening on every address with no `BASE_URL` draws no code: set `BASE_URL` to the address people reach.

## Constraints on counting

- Clicks go to the analytics store, under its rules: Do Not Track and Global Privacy Control are honoured, `excludedPaths` and `retentionDays` apply, no cookie is written, nothing is recorded unless analytics is on. Referrers and campaigns are stored under `analytics.profile: full` only.
- `/_admin/links` shows clicks over time, referrers, devices, campaigns, and under `full` the raw click log.
- `GET /api/admin/links` gives each link `clicks` over the last 30 days; `from` and `to` (ISO 8601) set another window, and a `from` after `to` answers `400`. A link nobody clicked reads `0`.

## Constraints on runtime links

- The operator console and the `link` automation action create links at runtime. Config always wins: neither may take a slug `links` declares, and a declared link can only be enabled or disabled in the console.
- Over HTTP (`POST /api/admin/links`), `validUntil` and `maxClicks` bound a link and `enabled` turns it off. A name the route does not know answers `400` naming it, and nothing is written.
- Deleting a runtime link stops it resolving and keeps its click history.

## Prove it live

`curl -s http://localhost:3000/l/pricing-test.svg | head -c 60` prints the start of an `<svg` document.
