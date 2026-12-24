# Consent Banner Look and Words

> Restyle the consent banner, rename its buttons in each language, and know which pages draw it.

Use when the person asks: "make the cookie banner match our brand", "rename Accept all", "translate the banner", "why is there no banner on the form page".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
consent:
  purposes:
    [{ id: analytics, label: Audience measurement, description: Counts visits anonymously. }]
  policyHref: /privacy-policy
design:
  components:
    consent-banner:
      parts:
        root: rounded-none border-2 # the card
        action: uppercase tracking-wide # every button at once
```

## Constraints

- Parts: `root` is the card, `title` and `description` its text, `action` every button at once, so both choices always look alike. Its position cannot be styled.
- Rename its text per language under `sovrium.consent.banner.*`: `title`, `description`, `policyLink`, `refuseAll`, `acceptAll`, `saveChoices`, `saved`.
- After a choice, focus returns to where the visitor was, and the banner never covers what they scroll or tab to.

## Constraints on where it is drawn

- A `/404` or `/500` page you declare draws the banner like any page.
- The engine's own not-found page (no `/404` declared) holds its tracker the same way; its error page has no tracker at all.
- A standalone form page (`forms[].path`) has no banner, unless the form declares `analytics.trackers`. A page placing the form with `formRef` draws none of its trackers.

## Prove it live

With the config above, the banner's card has square corners and both buttons are in capitals.
