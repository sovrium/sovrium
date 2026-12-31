# Consent Banner

> **Feature Area**: Pages - Interactivity Components
> **Schema**: `src/domain/models/app/consent/consent.ts`, `src/domain/models/app/pages/scripts.ts`
> **E2E Specs**: `specs/pages/interactivity/consent-banner.spec.ts`

---

## Overview

Declaring `consent` at the root of the app makes the engine draw a consent banner on every page and hold back what it gates until the visitor accepts the matching purpose:

- a page script (external or inline) whose `consent` key names a declared purpose;
- when a purpose with id `analytics` is declared, the tracker the built-in analytics puts on the page and every page `meta.analytics` provider, including the early connection to the origin of its scripts.

What is not gated stays out of the banner's reach and the manual says so: iframes, embeds, images and fonts loaded from another site, a `customHTML` block's own markup, any request a gated script makes once it has been accepted, `meta.customElements`, and the analytics events the server records itself (short-link clicks, QR scans, form submissions, an automation's `analytics` action), because the server cannot read the visitor's choice.

The banner draws on the pages the app declares. The engine's own not-found page carries the held tracker and no banner; its own error page and a standalone form page carry neither.

The banner is server-rendered markup plus a small inline script, never a client island. It renders only when `consent` is declared, sends no request to another site, and does not shift the page's layout. The visitor's choice is decided in their browser, so the same HTML is served to every visitor and the page cache keeps working.

### The banner

A non-modal region named by its heading, fixed at the bottom of the viewport on the inline-end side, built on the shadcn card anatomy (`data-slot="card"`): a title, one sentence with a link to `policyHref`, then either the one purpose's description or one unticked checkbox per purpose, then the actions. `Refuse all` and `Accept all` are two buttons of the same kind, on the same row, in that order; with several purposes a third button of the same kind, `Save my choices`, keeps only the ticked ones. After a choice, a status line announces it and the banner hides. Leaving the page, reloading or pressing Escape without choosing stores nothing, keeps everything gated, and the banner shows again on the next page.

Its look is restyled app-wide under `design.components.consent-banner`, like any component the engine draws: `root` is the card, `title` and `description` its two lines of text, and `action` every one of its buttons at once, so no style can make one choice easier to see than another. Where the banner sits stays the engine's. After `Accept all`, `Refuse all` or `Save my choices`, focus goes back to the element the visitor was on before entering the banner, passing over the floating badge beside it, or to the main content when there was none, never to the bare document. On a page laid out as a window-high shell, whose content column scrolls on its own, the banner keeps that column's end clear too.

```yaml
design:
  components:
    consent-banner:
      parts:
        root: rounded-none border-2
        title: font-serif
        action: uppercase tracking-wide
```

Every engine string goes through the interpreter strings and can be renamed per language under `sovrium.consent.banner.*` in `languages.translations`: `title`, `description`, `policyLink`, `refuseAll`, `acceptAll`, `saveChoices`, `saved`. Purpose labels and descriptions accept `$t:` keys.

### Accessibility target

The target is WCAG 2.1 AA. The banner also keeps the element that has keyboard focus from being covered by it, the intent of the WCAG 2.2 criterion "focus not obscured", because a fixed banner that hides the focused link fails keyboard users. The banner is a region with a heading, reachable from the keyboard, with a visible focus, no focus trap, and an announced outcome.

### The stored choice

The banner reads and writes the same browser store as `consent-choice`: `localStorage['sovrium.consent']` = `{ v, configVersion, at, purposes }`, described in `docs/user-stories/as-developer/pages/interactivity/consent-choice.md`.

- With a `consent` block, `configVersion` is `purposes:` followed by the declared purpose ids, sorted and joined by commas: `purposes:analytics`, `purposes:analytics,support-chat`. Adding or removing a purpose changes it, so a returning visitor is asked again. A choice stored by the analytics opt-out without a `consent` block carries `analytics`, which never matches, so it never counts as an acceptance.
- A choice is also asked again once `expiresAfterDays` days (180 by default, a product default) have passed since its `at` day.
- With a purpose declared, the purpose is off until the visitor grants it. Without one, the analytics opt-out keeps its meaning: on unless the visitor turns it off.

### What wins

Global Privacy Control and Do Not Track stop the built-in analytics when the site honours them, even after the visitor accepted the analytics purpose on the banner. They do not gate page scripts or `meta.analytics` providers, which follow the banner alone.

### How the setups compose

| Setup                                           | Built-in analytics                                     | Banner                                                                |
| ----------------------------------------------- | ------------------------------------------------------ | --------------------------------------------------------------------- |
| `audience-only` profile, no `analytics` purpose | Runs unless GPC, DNT or the visitor's opt-out stops it | None for analytics; a `consent-choice` is still the objection control |
| `full` profile, no `analytics` purpose          | The same, storing every field                          | None; the manual says consent may be required                         |
| Any profile, with an `analytics` purpose        | Held until the visitor accepts                         | Yes                                                                   |

### Refused configurations

- A script `consent` naming a purpose `consent.purposes` does not declare, or any script `consent` without a `consent` block.
- A `consent-choice` naming a purpose not declared (`analytics` is always valid: without that purpose it is the opt-out).
- `consent` together with page `meta.analytics` providers and no `analytics` purpose: declare a purpose with id `analytics`, or remove the providers.

---

## US-PAGES-INTERACTIVITY-CONSENT-BANNER: Ask visitors before the scripts and measurement my site gates

**As a** developer whose site loads a chat widget and measures its audience,
**I want to** declare the purposes my visitors are asked about and mark which scripts wait for which purpose, and get a banner the engine draws and translates,
**so that** nothing gated runs before a visitor accepts, refusing is as easy as accepting, and I write no consent script of my own.

### Configuration

```yaml
analytics: true
consent:
  purposes:
    - id: analytics
      label: $t:consent.purposes.analytics.label
      description: $t:consent.purposes.analytics.description
    - id: support-chat
      label: $t:consent.purposes.chat.label
      description: $t:consent.purposes.chat.description
  policyHref: /privacy
pages:
  - name: home
    path: /
    meta:
      analytics:
        providers:
          - name: plausible
            scripts:
              - src: https://plausible.io/js/script.js
    scripts:
      externalScripts:
        - src: https://chat.example.com/widget.js
          consent: support-chat
      inlineScripts:
        - code: window.chatGreeting = 'Hello'
          consent: support-chat
```

### Acceptance Criteria

| Spec ID                             | Criterion                                                                                                                                                                                                                                                                                         | Status |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-CONSENT-BANNER-001        | GIVEN an app declaring `consent`, WHEN a first-time visitor opens a page, THEN a region named by its heading shows the title, a link to `policyHref`, the purpose description, and Refuse all then Accept all as two buttons of the same kind on one row, neither pressed nor focused             | ✅     |
| APP-PAGES-CONSENT-BANNER-002        | GIVEN an app with no `consent` block, WHEN a page is opened, THEN the page holds no banner markup and no banner script                                                                                                                                                                            | ✅     |
| APP-PAGES-CONSENT-BANNER-003        | GIVEN an `analytics` purpose, WHEN a first-time visitor opens a page, THEN no page view is sent; WHEN they press Accept all, THEN a page view is sent from the same page without a reload, the outcome is announced, and the banner hides                                                         | ✅     |
| APP-PAGES-CONSENT-BANNER-004        | GIVEN an `analytics` purpose, WHEN the visitor presses Refuse all, THEN no page view is sent then or on the next pages and reloads, and the banner does not come back                                                                                                                             | ✅     |
| APP-PAGES-CONSENT-BANNER-005        | GIVEN an external script and an inline script gated on `support-chat`, WHEN the page loads, THEN the script's address is not fetched and the inline code has not run; WHEN the visitor accepts, THEN both run on the same page                                                                    | ✅     |
| APP-PAGES-CONSENT-BANNER-006        | GIVEN a page `meta.analytics` provider and an `analytics` purpose, WHEN the page loads, THEN the provider's script is not fetched and its init script has not run until the visitor accepts                                                                                                       | ✅     |
| APP-PAGES-CONSENT-BANNER-007        | GIVEN several purposes, WHEN the banner shows, THEN each purpose has an unticked checkbox; WHEN the visitor ticks one and presses Save my choices, THEN only that purpose's scripts run and the other stays held                                                                                  | ✅     |
| APP-PAGES-CONSENT-BANNER-008        | GIVEN the banner on screen, WHEN the visitor reloads, opens another page or presses Escape without choosing, THEN nothing is stored, nothing gated has run, and the banner shows again                                                                                                            | ✅     |
| APP-PAGES-CONSENT-BANNER-009        | GIVEN a visitor who accepted, WHEN the app adds a purpose, THEN the banner asks again and nothing gated runs until they choose; a choice stored by the analytics opt-out never counts as an acceptance                                                                                            | ✅     |
| APP-PAGES-CONSENT-BANNER-010        | GIVEN a visitor whose acceptance is older than `expiresAfterDays` (180 days by default), WHEN they come back, THEN the banner asks again and nothing is sent; one day younger, the choice holds                                                                                                   | ✅     |
| APP-PAGES-CONSENT-BANNER-011        | GIVEN a visitor who accepted the analytics purpose, WHEN their browser reports Global Privacy Control or Do Not Track, THEN no page view is sent, while a script gated on another accepted purpose still runs                                                                                     | ✅     |
| APP-PAGES-CONSENT-BANNER-012        | GIVEN a keyboard user, WHEN they tab through the page, THEN they reach Refuse all then Accept all with a visible focus, can tab past the banner without being trapped, the focused link at the end of the page is not covered by the banner, and the banner does not overlap a floating badge     | ✅     |
| APP-PAGES-CONSENT-BANNER-013        | GIVEN a page showing the banner, WHEN it renders, THEN it records no layout shift and makes no request to another site before a choice                                                                                                                                                            | ✅     |
| APP-PAGES-CONSENT-BANNER-014        | GIVEN a bilingual app, WHEN a visitor opens the French page, THEN the banner, its buttons and the purpose text are in French, from the author's `sovrium.consent.banner.*` and `$t:` translations                                                                                                 | ✅     |
| APP-PAGES-CONSENT-BANNER-015        | GIVEN a page served from the page cache, WHEN one visitor accepts and another arrives, THEN both receive the same HTML, the first sees no banner and is measured, and the second sees the banner and is not                                                                                       | ✅     |
| APP-PAGES-CONSENT-BANNER-016        | GIVEN a script `consent` or a `consent-choice` purpose naming an undeclared purpose, or `consent` with `meta.analytics` providers and no `analytics` purpose, WHEN the config is validated, THEN it is refused with a message naming the fix                                                      | ✅     |
| APP-PAGES-CONSENT-BANNER-017        | GIVEN `design.components.consent-banner`, WHEN the banner renders, THEN its card takes `root`, its title and description take `title` and `description`, and every button takes `action`, so Refuse all and Accept all keep the same look                                                         | ✅     |
| APP-PAGES-CONSENT-BANNER-018        | GIVEN a keyboard user, WHEN they press Accept all or Refuse all, THEN the banner hides, focus returns to the element they were on before entering the banner (or moves to the main content when there was none), never to the bare document, and the outcome is announced once by the status line | ✅     |
| APP-PAGES-CONSENT-BANNER-019        | GIVEN a page laid out as a window-high shell whose content column scrolls on its own, WHEN the visitor scrolls that column to its end or tabs to its last link, THEN the banner covers none of it                                                                                                 | ✅     |
| APP-PAGES-CONSENT-BANNER-020        | While the consent notice waits for an answer, an open dialog is the topmost layer: its button is not covered, is reached by keyboard and can be pressed, and the notice is still there to answer afterwards                                                                                       | ⏳     |
| APP-PAGES-CONSENT-BANNER-021        | The consent notice is drawn only on a page where something it asks about is counted or loaded: a page left out of the measurement, with no script waiting for a purpose, carries no notice                                                                                                        | ⏳     |
| APP-PAGES-CONSENT-BANNER-022        | At 320 and 390 pixels wide, while the notice waits for an answer, the end of the page stays in view: its last link is not covered and can be followed                                                                                                                                             | ⏳     |
| APP-PAGES-CONSENT-BANNER-023        | Once the visitor answers the notice with a tap or a click, the focus goes to the start of the page's content, never to the bare document                                                                                                                                                          | ⏳     |
| APP-PAGES-CONSENT-BANNER-REGRESSION | A developer declares consent, and the banner gates analytics, scripts and providers, re-asks when it should, honours the privacy signals, reads in two languages and works from the page cache                                                                                                    | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/consent/consent.ts`, `src/domain/models/app/consent/purposes.ts`, `src/domain/models/app/pages/scripts.ts`
- **Cross-validation**: `src/domain/models/app/consent/consent-validation.ts`
- **Stored choice**: `src/domain/models/app/analytics/privacy-signals-service.ts`
- **E2E Spec**: `specs/pages/interactivity/consent-banner.spec.ts`
