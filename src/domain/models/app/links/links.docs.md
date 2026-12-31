# Short Links

> Share one measurable address per campaign: declare short links that resolve under `/l`, count every click in your own database, and print their QR codes.

Use when the person asks: "a short link for the newsletter", "track how many people click the flyer link", "a link that stops working after June", "add UTM tags to our campaign link".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
links:
  - slug: spring-promo # served at /l/spring-promo
    to: https://example.com/pricing#plans
    title: 'Spring promo: pricing page'
    tags: [q2-launch]
    utm: { source: newsletter, medium: email, campaign: spring, content: banner, term: pricing }
    lifecycle:
      validUntil: '2026-06-30T23:59:59Z'
      maxClicks: 5000
```

<!-- sovrium:options LinkSchema depth=2 -->

<!-- sovrium:options LinkLifecycleSchema -->

## Constraints

- A link answers `302 Found` and is never cached, so every click is counted and expiry applies at once. The `/l` prefix is fixed, and one address serves every language.
- Use `links` for an address whose use you measure; use `redirects` (`301`, inherits the language prefix, not counted) for a page that moved.
- `utm` appends `utm_source`, `utm_medium`, `utm_campaign`, `utm_content`, `utm_term` to the destination, before any fragment. Parameters already on the destination are kept, and the visitor's own query string is carried through.
- A link not yet live answers `404`. An expired, exhausted or disabled link answers `410 Gone`.
- `maxClicks` is approximate: clicks are counted from analytics data, so only clicks inside `retentionDays` count (a capped link outliving retention starts a fresh budget), and a burst of simultaneous clicks can overshoot it slightly.

## Constraints on refusals

- At boot: a `pages`, `forms` or `redirects` path under `/l`; a duplicate `slug`; a link with both `to` and `targets`, or neither.
- A destination written as a path a browser sends to another site (`/\example.com`) is refused by `sovrium validate`, `start` and `build`, and the console and an automation refuse to save it. Write `https://example.com`.
- At runtime: a slug that does not look like one, or a destination other than a root-relative path or an `http(s)` URL; `javascript:` and `data:` answer `400`.
- Splitting traffic, QR codes, reading the click counts and links made at runtime: **Link Clicks, QR Codes and A/B Splits**.

## Prove it live

`curl -sI http://localhost:3000/l/spring-promo` answers `302` with a `Location` carrying `utm_source=newsletter`.
