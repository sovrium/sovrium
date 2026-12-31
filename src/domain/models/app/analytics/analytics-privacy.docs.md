# Analytics Privacy and Opt-Out

> What the built-in analytics stores under each profile, the privacy signals it honours, and the control that lets a visitor opt out.

Use when the person asks: "do I need a cookie banner for my stats", "let visitors refuse to be counted", "what do we store about visitors", "add an opt-out on the privacy page".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
analytics: true
pages:
  - name: privacy
    path: /privacy
    components:
      - type: consent-choice
        purpose: analytics # once off, the tracker sends nothing
```

## Constraints on what is stored

- No cookie and no browser storage by the tracker. A prerendered page sends nothing until it is opened. Only the visitor's own opt-out choice is stored in the browser.
- Under `audience-only` (the default): a page view keeps its path without query string, the referring host, device type, browser, operating system and language. An outbound click keeps where it went and from which page, without query strings. A short-link click or QR scan keeps the slug, its target, the destination without query string and the device. A form submission keeps the form's name and id. Short-link, QR and form events share one visitor identifier.
- Under `full`: also the page title, the full referrer, UTM values, screen size, full URLs with query strings, the submission id, and a per-visitor identifier on short-link, QR and form events.
- Identifiers are computed by the server and rotate daily. A restart starts new ones, so a visitor seen across it counts twice that day.
- Do Not Track and Global Privacy Control (`DNT: 1`, `Sec-GPC: 1`) are always honoured: nothing from that browser is stored, though a form submission is still saved. They do not stop an automation's `track` events.
- Erasing an account under `full` also deletes the form-submission events of that person's submissions.
- All data stays on your server.

## Constraints on consent and opt-out

- Setting no cookie does not settle consent: European rules also cover a script that makes the browser send visit information. Whether your deployment needs consent first is yours to assess, against the list above. Choosing a profile, a control and what the notice must cover: **Set up analytics and visitor consent**.
- To hold the tracker until a visitor accepts, declare a purpose with the id `analytics` under `consent`; see **Visitor consent**. The `consent-choice` control then starts off.
- The choice is stored in the visitor's browser under `sovrium.consent`, with no identifier; the server keeps no record.
- Short-link redirects and QR scans are answered by the server, which cannot read the choice, so they are still recorded. Under `audience-only` they carry no per-visitor identifier.

## Prove it live

On `/privacy`, turn the control off, browse two pages, and `GET /api/analytics/overview` counts no new page view.
