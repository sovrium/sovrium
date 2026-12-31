# Set up analytics and visitor consent

> Choose what the built-in analytics stores, whether it waits for a visitor's acceptance, and how visitors object, and see what each choice leaves for you to decide.

Use when the person asks: "add audience stats to my site", "do I need a cookie banner?", "let visitors opt out of tracking", "show a consent banner before measuring visits".

## Operation

No operation ships for this yet: edit the config below. Sovrium measures the audience on your own server, with no cookie. This guide is not legal advice.

```yaml
analytics:
  profile: audience-only # the default; full keeps more
consent:
  purposes:
    - id: analytics # the tracker waits until the visitor accepts
      label: Audience measurement
      description: Counts visits to our pages so we can see what people read.
  policyHref: /privacy
```

## Constraints on the profile

`analytics.profile` decides what each event keeps. The server applies it, whatever the tracker sends.

- `audience-only` (default): a page view keeps the path without its query string, the referring host, device, browser, system and language. Short-link clicks, QR scans and form submissions share one identifier for every event. Reports show rounded counts by the day, individual rows hidden.
- `full`: all of that, plus the page title, the full referrer, UTM values and the screen size. Short-link clicks, QR scans and form submissions carry a per-visitor identifier. Reports show stored counts by the hour, events listed.
- Under `audience-only`, a count from 1 to 9 reads 10, any other count the nearest 10, and 0 stays 0. Shares use the rounded counts. An hourly series is refused. `GET /api/analytics/events` lists custom events only, without identifiers.

## Constraints on switching profiles

- **Switching to `audience-only` rewrites stored events** at the next start: the excluded fields are stripped for good. Take a backup first if you may need them.
- **An upgrade can do the same.** With no `profile`, the first start on a database that holds no recorded profile strips existing events.
- **Restoring a backup taken under `full`** sweeps again at the next start.
- **Switching to `full`** touches nothing. Older rows stay minimised.

## Constraints on how visitors decide

- A browser sending Do Not Track (`DNT: 1`) or Global Privacy Control (`Sec-GPC: 1`) has no page views, clicks, QR scans or form-submission events recorded. Its forms are still saved. No setting turns either signal off. What GPC means outside the United States is not settled, so say in your notice how you treat it.
- **An opt-out**: the `consent-choice` component. The tracker runs, and a visitor turns it off. Place it on your privacy page. See **Interactive Components**.
- **A banner**: the `consent` key. With an `analytics` purpose, the tracker waits until the visitor accepts, on any profile. See **Visitor Consent**. A banner needs its control too: add a `consent-choice` naming the purpose, so a visitor can change their mind later.
- Without an `analytics` purpose there is no banner for analytics: under `audience-only` the tracker runs unless GPC, DNT or the opt-out stops it, and `consent-choice` is still needed; under `full` it runs the same, storing every field, and consent may be required.
- **A signal beats an acceptance.** Your reports count fewer people than accepted. Signals do not reach what the banner gates: page scripts and `meta.analytics` providers follow the banner alone.
- Refused at validation: `consent` with `meta.analytics` providers and no `analytics` purpose. Declare one.

## Prove it live

Open a page in a private window: with an `analytics` purpose the banner shows and no page view is recorded until you accept; the analytics report then counts the visit.

## Related reading

- **Analytics events the banner does not hold**, **Write your analytics privacy notice**, **Analytics and the CNIL's audience measurement framework**.
- **Analytics**: every option, what a row holds, the read endpoints. **Visitor Consent**: the `consent` key and how a stored choice expires.
