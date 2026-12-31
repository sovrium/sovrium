# On-Page Outbound Click Tracking

> **Feature Area**: Links - recording clicks on outbound links in rendered pages
> **Schema**: `src/domain/models/app/analytics/` (an `event_type` value of its own; no table of its own)
> **E2E Specs**: `specs/links/on-page-click-tracking.spec.ts`

---

## Overview

A short link measures the links you _made_. This measures the links you _have_ — every external
anchor already in a rendered page: the partner in the footer, the documentation link in a callout, the
"powered by" in a template.

It needs no short link and no config change per link. The tracking script carries a click
delegate, and the events land in the same store as everything else.

---

## US-LINKS-ON-PAGE-CLICK-TRACKING: See which outbound links the audience actually follows

**As a** developer whose pages link out to partners, docs and downloads,
**I want to** have clicks on external links recorded automatically,
**so that** I can tell which of them anyone uses, without wrapping each one in a short link first.

### What is and is not recorded

|                                                        | Recorded                                 |
| ------------------------------------------------------ | ---------------------------------------- |
| A click on an anchor whose host differs from the app's | **Yes** — `outbound_click`               |
| A click on an internal anchor                          | **No** — see below                       |
| A click on `/l/{slug}` from within a page              | **No** — the redirect already records it |
| `mailto:`, `tel:`, `javascript:`                       | **No**                                   |

**Internal clicks are deliberately not tracked, and this is the one decision worth defending.** The
next page view records the same navigation, so an `internal_click` event would be a second row for a
journey the store already holds — the highest-volume event kind in the system, for data it already
has. That duplication is the reason the whole feature is shaped the way it is
([DEC-084](../../decisions.md) D6), and it applies here as much as to a counter column.

If per-element attribution inside a page is ever genuinely needed, it is a different feature with a
different name, not this one widened.

### How it works

The script served at `/assets/analytics.js` carries one capture-phase delegate. On a qualifying
click it sends a beacon and **does not** interfere with the navigation — `navigator.sendBeacon`
survives the page unloading, which is exactly why it is the right transport and a `fetch` is not.

```
click on <a href="https://partner.example/x">
  ↓  sendBeacon('/api/analytics/click', { href, hostname, pagePath })
  ↓  navigation proceeds — unblocked, unchanged
```

The endpoint is a sibling of the page-view collector, not an overload of it: the deployed
`/assets/analytics.js` already speaks a terse one-letter page-view contract, and widening that payload
with a discriminant would risk clients mid-flight.

### Privacy

Identical gating to every other event: `app.analytics` must be enabled, Do Not Track and
Global Privacy Control are always honoured, and `excludedPaths` applies to the **page** the click happened on. A visitor who has asked
not to be tracked follows the link all the same — declining to be measured is not declining to be
served.

### Per-address limit

The click endpoint is public, so it is limited per address: one address may record 120 outbound
clicks a minute. Past that, the beacon still answers `204` and nothing is stored, so the visitor's
navigation never meets an error. Clicks and page views have separate budgets, so a burst of clicks
never silences the next page view. The limit is fixed by the engine; no config key or variable
changes it.

### Acceptance Criteria

| Spec ID                                     | Criterion                                                                                                                                                                        | Status |
| ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-LINKS-ON-PAGE-CLICK-TRACKING-001        | Clicking an external anchor records one `outbound_click` event                                                                                                                   | ✅     |
| APP-LINKS-ON-PAGE-CLICK-TRACKING-002        | The event carries `href`, `hostname` and the `pagePath` it happened on                                                                                                           | ✅     |
| APP-LINKS-ON-PAGE-CLICK-TRACKING-003        | `event_name` is the destination hostname, so grouping by it needs no extraction                                                                                                  | ✅     |
| APP-LINKS-ON-PAGE-CLICK-TRACKING-004        | An INTERNAL anchor records nothing, since the following page view already covers it                                                                                              | ✅     |
| APP-LINKS-ON-PAGE-CLICK-TRACKING-005        | An anchor pointing at `/l/{slug}` records nothing, since the redirect records it instead                                                                                         | ✅     |
| APP-LINKS-ON-PAGE-CLICK-TRACKING-006        | `mailto:`, `tel:` and non-http schemes are ignored                                                                                                                               | ✅     |
| APP-LINKS-ON-PAGE-CLICK-TRACKING-007        | The navigation is never blocked or delayed by the beacon                                                                                                                         | ✅     |
| APP-LINKS-ON-PAGE-CLICK-TRACKING-008        | A `DNT: 1` visitor records nothing and still follows the link                                                                                                                    | ✅     |
| APP-LINKS-ON-PAGE-CLICK-TRACKING-009        | A page under `excludedPaths` records nothing                                                                                                                                     | ✅     |
| APP-LINKS-ON-PAGE-CLICK-TRACKING-010        | A beacon whose destination or page path exceeds 2048 characters, or whose hostname exceeds 253, is refused with 400 and nothing is stored; one at those limits is recorded whole | ✅     |
| APP-LINKS-ON-PAGE-CLICK-TRACKING-011        | A click beacon sent with `DNT: 1` stores nothing, in the shorthand and the object form alike                                                                                     | ✅     |
| APP-LINKS-ON-PAGE-CLICK-TRACKING-012        | A click beacon sent with `Sec-GPC: 1` stores nothing, on every app, while one sent with `Sec-GPC: 0` is recorded                                                                 | ✅     |
| APP-LINKS-ON-PAGE-CLICK-TRACKING-013        | Under the audience-only profile, an outbound click stores its destination and its page without their query strings, while the full profile stores them whole                     | ✅     |
| APP-LINKS-ON-PAGE-CLICK-TRACKING-014        | One address may record 120 outbound clicks a minute; past that the beacon still answers 204 and stores nothing, while its page views and another address keep their own budgets  | ✅     |
| APP-LINKS-ON-PAGE-CLICK-TRACKING-REGRESSION | Outbound recorded, internal and short-link anchors not, navigation unaffected throughout                                                                                         | ✅     |

### Implementation References

- **Script**: `src/infrastructure/analytics/tracking-script.ts` — one capture-phase delegate
- **Endpoint**: `POST /api/analytics/click`, sibling to `handleCollect`, same five-step shape
  (excluded-path → DNT → fire-and-forget → 204)
- **Store**: the existing `system.analytics_events`; a new `event_type` value needs no DDL (DEC-019)

### Cross-References

- [Click events](click-events.md) — the pipeline and the one-store rule
