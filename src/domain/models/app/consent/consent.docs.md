# Visitor consent

> Declare the purposes a visitor is asked about, the page that explains them, and how long a choice is kept.

Declare `consent` and every page shows a banner. What a purpose gates waits until the visitor accepts it.

```yaml
consent:
  purposes:
    - id: analytics # also holds back the built-in analytics tracker
      label: $t:consent.analytics.label
      description: $t:consent.analytics.description
  policyHref: /privacy-policy
  expiresAfterDays: 180
```

**Refuse all** and **Accept all** are equal buttons side by side, and nothing is ticked in advance. A visitor who leaves without choosing stores nothing, runs nothing gated, and is asked again on the next page.

<!-- sovrium:options ConsentSchema -->

Each purpose has an `id` (declared once), a `label` and a `description`; both accept `$t:` keys. `policyHref` is a site path or an `http(s)` address. `expiresAfterDays` runs from 1 to 730.

## What it holds back

- A page script, in `externalScripts` or `inlineScripts`, whose `consent` names a purpose. It is neither fetched nor run until that purpose is accepted, then runs on the same page.
- With a purpose named `analytics`: the built-in analytics tracker (page views and outgoing clicks) and every `meta.analytics` provider.

:::details What the banner does not reach

Review these yourself:

- Iframes and embeds, images and fonts from another site, `customHTML` markup, and requests an accepted script makes.
- The tags in `meta.customElements`.
- Events the server records itself: a short-link click, a QR scan, a form submission and an automation's `analytics` action. They are recorded whatever the visitor chose. Under the `full` profile, the first three carry a per-visitor identifier. A form leaves with `analytics.enabled: false`.
- A script declared only on a page reached by in-app navigation runs on that page's next full load.

:::

:::details When the config or a page draws no banner

- `meta.analytics` providers with `consent` but no `analytics` purpose are refused at validation. Add the purpose.
- The engine's own not-found page (with no `/404` declared) holds its tracker the same way. Its error page has no tracker at all.
- A standalone form page (`forms[].path`) has no banner, unless the form declares `analytics.trackers`. A page placing the form with `formRef` draws none of its trackers.
- A `/404` or `/500` page you declare draws the banner like any page.

:::

## With analytics

| Setup                                    | Tracker on the page                                                                | Banner                                                                              |
| ---------------------------------------- | ---------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `audience-only`, no `analytics` purpose  | Runs unless Global Privacy Control, Do Not Track or the visitor's opt-out stops it | None for analytics; a `consent-choice` control is still the visitor's way to object |
| `full`, no `analytics` purpose           | The same, storing every field                                                      | None; consent may be required, and that assessment is yours                         |
| Any profile, with an `analytics` purpose | Held until the visitor accepts                                                     | Yes                                                                                 |

See **Set up analytics and visitor consent** to choose. Global Privacy Control and Do Not Track, when honoured, stop the tracker even after acceptance, and stop short-link, QR and form events. They do not stop an automation's `analytics` action, page scripts or `meta.analytics` providers.

## The stored choice

The choice lives in the visitor's browser under `sovrium.consent`; the server keeps no record. A `consent-choice` control naming a purpose lets the visitor grant or withdraw it at any time. Withdrawing stops trackers from the next page load.

The banner asks again when the purposes change and `expiresAfterDays` after the choice, 180 by default. Set the value your own obligations require. A choice made through the opt-out control never counts as an acceptance.

## Look and words

Restyle it under `design.components.consent-banner`: `root` is the card, `title` and `description` its text, and `action` every button at once, so both choices always look alike. Its position cannot be styled.

```yaml
design:
  components:
    consent-banner:
      parts:
        root: rounded-none border-2
        action: uppercase tracking-wide
```

Rename its text per language under `sovrium.consent.banner.*`: `title`, `description`, `policyLink`, `refuseAll`, `acceptAll`, `saveChoices`, `saved`. After a choice, focus returns to where the visitor was, and the banner never covers what they scroll or tab to.
