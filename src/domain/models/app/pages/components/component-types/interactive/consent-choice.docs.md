# Visitor Consent Choice

> The `consent-choice` component: a visitor's own on-or-off choice for one purpose, such as analytics, kept in their browser.

Use when the person asks: "let visitors opt out of analytics", "add a Do not measure my visits button", "put a privacy choice on the cookies page", "let people withdraw their consent".

## Operation

No operation ships for this yet: edit the config below.

## Config

`purpose` is `analytics`, or any purpose declared in `consent`. It also withdraws a choice.

```yaml
pages:
  - name: privacy
    path: /privacy
    components:
      - type: consent-choice
        purpose: analytics
        label: Measure my visits
        grantedText: Your visits to this site are measured.
        deniedText: Your visits to this site are not measured.
      - type: consent-choice
        purpose: analytics
        display: buttons # one to grant, one to refuse
        label: Audience measurement # names the pair
        grantLabel: Measure my visits
        refuseLabel: Do not measure my visits
```

<!-- sovrium:options type:consent-choice -->

## Constraints

- The choice stays in the visitor's browser across pages and visits.
- Every text accepts a `$t:` key. Leave one out for the built-in wording, renamed under `sovrium.consent.analytics.label`, `.granted`, `.denied`, `.signal` and `.noScript`.
- With `display: buttons`, before a choice neither button is pressed; the pressed one carries a check mark.
- The buttons' built-in words are renamed under `sovrium.consent.analytics.grant` and `.refuse`, and for a declared purpose under `sovrium.consent.purpose.grant` and `.refuse`.
- When the browser sends Global Privacy Control or Do Not Track and the site honours it, the control is disabled and shows `signalText`.
- Without JavaScript it shows `noScriptText`, and nothing is measured.
- What the choice covers is in the analytics guide, under "Letting visitors opt out".

## Prove it live

Open `/privacy`, click "Do not measure my visits" and reload: that button is still pressed, with its check mark.
