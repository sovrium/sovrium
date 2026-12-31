# Visitor consent

> Declare the purposes a visitor is asked about, the page that explains them, and how long a choice is kept.

Use when the person asks: "add a cookie banner", "ask visitors before we track them", "hold back the chat widget until people accept", "visitors must be able to change their mind".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
consent:
  purposes:
    - id: analytics # also holds back the built-in analytics tracker
      label: $t:consent.analytics.label
      description: $t:consent.analytics.description
  policyHref: /privacy-policy
  expiresAfterDays: 180
```

<!-- sovrium:options ConsentSchema -->

## Constraints

- Declaring `consent` shows a banner on every page. **Refuse all** and **Accept all** are equal buttons side by side; nothing is ticked in advance. A visitor who leaves without choosing stores nothing, runs nothing gated, and is asked again on the next page.
- Each purpose has an `id` (declared once), a `label` and a `description`; both accept `$t:` keys. `policyHref` is a site path or an `http(s)` address. `expiresAfterDays` runs from 1 to 730.
- Held back until the purpose is accepted, then run on the same page: a page script (`externalScripts` or `inlineScripts`) whose `consent` names the purpose. With a purpose named `analytics`: the built-in tracker (page views and outgoing clicks) and every `meta.analytics` provider.
- Refused at validation: `meta.analytics` providers with `consent` but no `analytics` purpose. Add the purpose.
- The choice lives in the visitor's browser under `sovrium.consent`; the server keeps no record. A `consent-choice` control naming a purpose lets the visitor grant or withdraw it at any time; withdrawing stops trackers from the next page load.
- The banner asks again when the purposes change, and `expiresAfterDays` after the choice (180 by default). Set what your own obligations require. A choice made through the opt-out control never counts as an acceptance.

## Constraints on what the banner does not reach

Review these yourself:

- iframes and embeds, images and fonts from another site, `customHTML` markup, requests an accepted script makes, and the tags in `meta.customElements`;
- events the server records itself: a short-link click, a QR scan, a form submission and an automation's `analytics` action, recorded whatever the visitor chose. Under the `full` profile the first three carry a per-visitor identifier; a form leaves with `analytics.enabled: false`;
- a script declared only on a page reached by in-app navigation runs on that page's next full load.

## Constraints with analytics

- `audience-only` with no `analytics` purpose: the tracker runs unless Global Privacy Control, Do Not Track or the visitor's opt-out stops it; no banner for analytics, and a `consent-choice` control stays the visitor's way to object.
- `full` with no `analytics` purpose: the same, storing every field; no banner, and whether consent is required is your assessment.
- Any profile with an `analytics` purpose: the tracker waits for acceptance. To choose, read **Set up analytics and visitor consent**.
- Global Privacy Control and Do Not Track, when honoured, stop the tracker even after acceptance, and stop short-link, QR and form events; never an automation's `analytics` action, page scripts or `meta.analytics` providers.
- Styling, wording and the pages without a banner: **Consent Banner Look and Words**.

## Prove it live

Open any page in a private window: the banner shows two equal buttons, and no request to the analytics endpoint leaves before **Accept all**.
