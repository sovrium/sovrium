# Consent Choice

> **Feature Area**: Pages - Interactivity Components
> **Schema**: `src/domain/models/app/pages/components/component-types/interactive/consent-choice.ts`
> **E2E Specs**: `specs/pages/interactivity/consent-choice.spec.ts`

---

## Overview

`consent-choice` places a visitor's own on-or-off choice about one purpose on a page. The purpose is `analytics`, the built-in audience measurement, or any purpose the app declares in `consent.purposes` (see `docs/user-stories/as-developer/pages/interactivity/consent-banner.md`). Without a declared purpose, the `analytics` control is how a site offers its visitors a way to object to measurement, from configuration alone: the purpose is on unless the visitor turns it off. With the purpose declared, the same control is the way to withdraw an acceptance given on the banner: the purpose is off until the visitor grants it. The visitor's behaviour is described in `docs/user-stories/as-end-user/pages/interactivity/analytics-opt-out.md`.

The control is a server-rendered toggle button with a small inline script, not a client island. Its labels go through the app's translation catalogue like any other component text.

### The stored choice

The choice lives in the visitor's browser, under one `localStorage` key on the site's own origin, `sovrium.consent`. Its value is a JSON object:

| Field           | Holds                                                                    |
| --------------- | ------------------------------------------------------------------------ |
| `v`             | The format version of the stored value, `1`                              |
| `configVersion` | Which set of purposes the site declared when the choice was made         |
| `at`            | The day the choice was made, as `YYYY-MM-DD` (a day, not a time)         |
| `purposes`      | Each purpose id mapped to `granted` or `denied`, for example `analytics` |

The server keeps no record of the choice. The same key is the one store every consent control and the consent banner read and write, so a page holding two controls, or a control and the banner, agree on one answer.

`configVersion` is `analytics` for the opt-out (no `consent` block). With a `consent` block it is `purposes:` followed by the declared ids, sorted and joined by commas (`purposes:analytics,support-chat`), so a stored choice is asked again when the declared set changes, and an opt-out record never counts as an acceptance.

### Component Types Covered

| Component      | Schema Type      | Purpose                                                       |
| -------------- | ---------------- | ------------------------------------------------------------- |
| Consent Choice | `consent-choice` | A visitor's own on-or-off choice about one purpose, persisted |

---

## US-PAGES-INTERACTIVITY-CONSENT-CHOICE: Place a visitor's analytics choice on a page

**As a** developer,
**I want to** place a control on my privacy page that lets each visitor turn the measurement of their visits off and on, with labels in every language my app serves,
**so that** my site offers an easily reached way to object to audience measurement without my writing any script of my own.

### Configuration

```yaml
languages:
  default: en
  supported:
    - { code: en, locale: en-US, label: English }
    - { code: fr, locale: fr-FR, label: Français }
  translations:
    en:
      privacy.measureVisits: Measure my visits
      privacy.measured: Your visits to this site are measured.
      privacy.notMeasured: Your visits to this site are not measured.
      privacy.noScript: JavaScript is off in this browser, so none of your visits are measured.
    fr:
      privacy.measureVisits: Mesurer mes visites
      privacy.measured: Vos visites sur ce site sont mesurées.
      privacy.notMeasured: Vos visites sur ce site ne sont pas mesurées.
      privacy.noScript: JavaScript est désactivé dans ce navigateur, aucune de vos visites n'est donc mesurée.
analytics: true
pages:
  - name: privacy
    path: /privacy
    components:
      - type: consent-choice
        purpose: analytics
        label: $t:privacy.measureVisits
        grantedText: $t:privacy.measured
        deniedText: $t:privacy.notMeasured
        noScriptText: $t:privacy.noScript
```

### Acceptance Criteria

| Spec ID                             | Criterion                                                                                                                                                                                                                                                                                                                                                                                                                                      | Status |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-CONSENT-CHOICE-001        | GIVEN a `consent-choice` for `analytics` with translated labels, WHEN a first-time visitor opens the page in English and in French, THEN one toggle button carries the translated name, is pressed, and the status reads the measured text                                                                                                                                                                                                     | ✅     |
| APP-PAGES-CONSENT-CHOICE-002        | GIVEN the same page, WHEN the browser runs no JavaScript, THEN the no-script message is shown and no toggle button is offered                                                                                                                                                                                                                                                                                                                  | ✅     |
| APP-PAGES-CONSENT-CHOICE-003        | GIVEN two `consent-choice` controls for `analytics` on one page, WHEN the visitor presses one, THEN both show the off state, because they read one stored choice                                                                                                                                                                                                                                                                               | ✅     |
| APP-PAGES-CONSENT-CHOICE-004        | GIVEN a `consent-choice` for a declared `support-chat` purpose gating a chat script, WHEN a first-time visitor opens the page, THEN the control is not pressed and the script is not fetched; WHEN they press it, THEN the script runs and the stored choice grants the purpose; WHEN they press it again and reload, THEN the script is no longer fetched                                                                                     | ✅     |
| APP-PAGES-CONSENT-CHOICE-005        | GIVEN a `consent-choice` for `analytics` with `display: buttons` and no button labels, WHEN a first-time visitor opens the page in English and in French, THEN a group named by the translated label holds two buttons, Measure my visits and Do not measure my visits (Mesurer mes visites and Ne pas mesurer mes visites), neither pressed, and the status reads the measured text                                                           | ✅     |
| APP-PAGES-CONSENT-CHOICE-006        | GIVEN a declared `support-chat` purpose drawn as two buttons with `grantLabel` and `refuseLabel`, WHEN the visitor presses refuse, THEN refuse is pressed, grant is not, the status reads the denied text, the choice is stored as denied and the script is not fetched; WHEN she presses grant, THEN grant is pressed, refuse is not, the script runs and the choice is stored as granted; WHEN she presses grant again, THEN nothing changes | ✅     |
| APP-PAGES-CONSENT-CHOICE-007        | GIVEN an `analytics` choice drawn as two buttons, WHEN a browser sending Global Privacy Control opens the page, THEN both buttons are disabled, neither is pressed, and the status reads the signal text                                                                                                                                                                                                                                       | ✅     |
| APP-PAGES-CONSENT-CHOICE-008        | With `display: buttons`, nothing is stored before a press, nor on a press while a privacy signal disables the buttons                                                                                                                                                                                                                                                                                                                          | ✅     |
| APP-PAGES-CONSENT-CHOICE-REGRESSION | A developer places a translated choice, and it renders, falls back without JavaScript, stays in step across controls, and grants and withdraws a declared purpose                                                                                                                                                                                                                                                                              | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/interactive/consent-choice.ts`
- **E2E Spec**: `specs/pages/interactivity/consent-choice.spec.ts`
