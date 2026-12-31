# Write your analytics privacy notice

> What remains yours once the built-in analytics is set up (the legal basis, the notice, retention, paths that name people) and a notice to start from for each profile.

Use when the person asks: "write the analytics part of my privacy policy", "what do I tell visitors about the stats?", "how long should I keep analytics data?", "my URLs contain member names".

## Operation

No operation ships for this yet: edit the config below, then adapt the notice. It is a draft, not legal advice.

```yaml
analytics:
  retentionDays: 180 # 365 when unset; set the period you can justify
  excludedPaths: [/members/*] # paths that name people
```

## Constraints that remain yours

- **The legal basis.** Consent or another basis is your decision. `audience-only` reduces what is stored; it does not decide the question.
- **The notice.** Name what you collect, why, for how long, and how you treat the signals. Add your embeds, scripts and `meta.analytics` providers.
- **The control's place.** A `consent-choice` nobody can find is not a way to object.
- **No cross-referencing.** Nothing stops an automation or an export from joining analytics to your records. Keep it from happening.
- **Paths that name people.** A path like `/members/alice` is stored as written. List it under `analytics.excludedPaths`, or move the name out of the URL.
- **Retention.** `analytics.retentionDays` defaults to 365. Set the period you can justify.
- **The assessment.** Keep your conclusion, and revisit it when the setup changes.

## Notice: every profile

```text
Audience measurement. We measure visits to this site with analytics built into the
software that runs it, on our own servers, to see [which pages are read and where
visitors come from]. It sets no cookie and sends nothing to another company. We keep
this data for [365] days. Each event is stored with its date and time, a visitor
identifier that changes every day and a session identifier.

How to object. Use the control at [link to your consent-choice]. Your choice stays in
your browser and holds no identifier. If your browser sends Global Privacy Control or
Do Not Track, we record no page views, outbound clicks, short-link clicks, QR scans or
form submission events. The control does not reach short-link clicks, QR scans or form
submission events, because our server answers them without reading your choice; [how
to reach us about them].
```

With an `analytics` purpose, add that page views wait until the visitor accepts, and that short-link clicks, QR scans and form submission events do not.

## Notice: audience-only

```text
For a page view we keep the page address without its query string, the referring site,
and your device type, browser, operating system and language. For a link you follow
out of this site, we keep where it went and the page it was on, without query strings.
For a short link or QR code, we keep the link, where it led, and your device type,
browser and operating system. For a form, we keep which form was submitted. Those last
three carry one identifier shared by every visitor. Our reports show rounded counts by
the day.
```

## Notice: full

```text
For a page view we keep the page address, its title, the full address you came from,
campaign values, your screen size, and your device type, browser, operating system and
language. For a link you follow out of this site, we keep the full addresses. For a
short link, a QR code or a form submission, we also keep a per-visitor identifier, and
for a form, the id of your submission. Our reports show counts by the hour, and our
administrators can list individual events.
```

## Prove it live

Open `/members/alice`, then the analytics report: no page view is listed for that path.
