# Analytics Opt-Out

> **Feature Area**: Pages - Interactivity Components
> **Schema**: `src/domain/models/app/pages/components/component-types/interactive/consent-choice.ts`
> **E2E Specs**: `specs/pages/interactivity/analytics-opt-out.spec.ts`

---

## Overview

A site that measures its audience with the built-in analytics can place a `consent-choice` control for the `analytics` purpose, typically on its privacy page. A visitor uses it to turn the measurement of their own visits off, and back on. The choice is kept in their own browser, so it holds across reloads, across pages, and on later visits to the same site, until they change it.

The control is the visitor's side of the configuration described in `docs/user-stories/as-developer/pages/interactivity/consent-choice.md`.

### What the opt-out reaches

The tracker the engine adds to every page reads the stored choice before each page view (including `pushState` navigation) and before each outgoing-link click. Short-link redirects (`/l/{slug}`) and QR scans are answered by the server, which cannot read the visitor's browser storage, so the opt-out does not reach them; under the default `audience-only` profile those requests carry no per-visitor identifier.

### With an analytics purpose declared

When the app declares a purpose with id `analytics` in `consent.purposes`, the meaning flips from objection to consent: nothing is measured until the visitor accepts, on the consent banner or with this control, and the same control then withdraws that acceptance. See `docs/user-stories/as-developer/pages/interactivity/consent-banner.md`.

### Precedence

A browser privacy signal the site honours (Global Privacy Control, Do Not Track) still wins: while it is set, nothing is sent, whatever the stored choice says, and the control says why.

---

## US-PAGES-INTERACTIVITY-ANALYTICS-OPT-OUT: Turn the measurement of my visits off and on

**As a** visitor of a site built with Sovrium,
**I want to** turn the measurement of my visits off with one control, and have that choice respected on every later page and visit until I change it,
**so that** I can object to audience measurement without changing browser settings, and come back to it if I change my mind.

### Configuration

```yaml
pages:
  - name: privacy
    path: /privacy
    components:
      - type: consent-choice
        purpose: analytics
        label: $t:privacy.measureVisits
        grantedText: $t:privacy.measured
        deniedText: $t:privacy.notMeasured
        signalText: $t:privacy.signal
        noScriptText: $t:privacy.noScript
```

### Acceptance Criteria

| Spec ID                          | Criterion                                                                                                                                                                                                                                                                                                  | Status |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-ANALYTICS-OPT-OUT-001        | GIVEN a visitor whose page views are measured, WHEN they press the control, THEN the same page sends no page view on a `pushState` navigation and no outgoing-click report when they follow an external link                                                                                               | ✅     |
| APP-ANALYTICS-OPT-OUT-002        | GIVEN a visitor who has opted out, WHEN they reload, open another page, or come back in a new tab, THEN no page view is sent, and the control shows the off state with the not-measured status                                                                                                             | ✅     |
| APP-ANALYTICS-OPT-OUT-003        | GIVEN a visitor who has opted out, WHEN they press the control again, THEN the control shows the on state and the next page view is sent again                                                                                                                                                             | ✅     |
| APP-ANALYTICS-OPT-OUT-004        | GIVEN a visitor who has made a choice, WHEN the site reads their browser storage, THEN one key holds a version, the version of the site's purposes, the day the choice was made, and the purpose mapped to granted or denied                                                                               | ✅     |
| APP-ANALYTICS-OPT-OUT-005        | GIVEN a visitor whose stored choice says granted, WHEN their browser sends Global Privacy Control or Do Not Track, THEN nothing is sent and the control is disabled, not pressed, and shows the signal status                                                                                              | ✅     |
| APP-ANALYTICS-OPT-OUT-006        | GIVEN a keyboard user, WHEN they tab to the control and press Space or Enter, THEN it shows a visible focus indicator, keeps its accessible name, flips its pressed state, and its status line announces the new state                                                                                     | ✅     |
| APP-ANALYTICS-OPT-OUT-007        | GIVEN a site declaring an `analytics` purpose, WHEN a first-time visitor opens the privacy page, THEN the control is not pressed and nothing is sent; WHEN they accept on the banner, THEN the control shows the on state; WHEN they press it, THEN no further page view is sent, on this page or the next | ✅     |
| APP-ANALYTICS-OPT-OUT-REGRESSION | A visitor opts out, stays opted out across pages and reloads, sees a privacy signal win, opts back in, and withdraws an acceptance given on the banner                                                                                                                                                     | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/interactive/consent-choice.ts`
- **Tracker**: `src/presentation/render/page/analytics-beacon-script.ts`, `src/domain/models/app/analytics/privacy-signals-service.ts`
- **E2E Spec**: `specs/pages/interactivity/analytics-opt-out.spec.ts`
