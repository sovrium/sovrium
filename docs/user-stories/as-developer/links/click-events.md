# Link Click Events

> **Feature Area**: Links - Click recording on the unified analytics store
> **Schema**: `src/domain/models/app/analytics/event-type.ts`
> **E2E Specs**: `specs/links/click-events.spec.ts`

---

## Overview

Every `/l/{slug}` resolution records a click. This story is about _where_ it is recorded and _why
there is only one place_.

Sovrium already has a first-party analytics engine that sets no cookie: a server-computed visitor identifier rotated daily, Do Not Track
support, configurable retention, and six aggregation readers computing time series, referrers,
devices and campaigns. A link click is not a new kind of measurement — it is an event with a different
type on the same pipeline. [DEC-019](../../decisions.md) anticipated exactly this: _"adding a new
`event_type` value requires zero DDL changes."_

---

## US-LINKS-CLICK-EVENTS: Record clicks once, and read them with what already exists

**As a** developer who has enabled analytics,
**I want to** record link clicks in the same store as page views, with the same privacy guarantees and
the same property names,
**so that** I can read campaign performance through the reports I already have, and I am never shown
two numbers for the same thing that disagree with each other.

### One tracking store

A click is written to exactly one place: a row in `system.analytics_events`. There is no
`link_clicks` table and no `clickCount` column on the link.

That is a correctness decision, not a tidiness one. A denormalised counter and a `COUNT(*)` over the
event log **will** diverge — a visitor sending `DNT: 1` is not recorded, an operator may have
analytics switched off entirely, and retention purges old events on a schedule. Shipping both numbers
means shipping a discrepancy, and the first support ticket is "your two figures disagree". So there is
one number, and its bounds are documented (see [Lifecycle](lifecycle.md) on `maxClicks`).

### Event shapes

Two event types, both indexed on `(app_name, event_type, timestamp)`:

| `event_type` | `event_name` | Recorded when                         |
| ------------ | ------------ | ------------------------------------- |
| `link_click` | the slug     | `/l/{slug}` resolves to a destination |
| `qr_scan`    | the slug     | the same, with the QR marker present  |

`properties` deliberately mirrors a page view's key names — `utmSource`, `utmMedium`, `utmCampaign`,
`utmContent`, `utmTerm`, `deviceType`, `browserName`, `osName`, `language`, `referrerUrl`,
`referrerDomain` — plus `slug`, `source` (`config` or `db`), `destination` and `targetIndex`.

The mirroring is what makes the reuse free: a "clicks by device" panel runs the _same_ aggregation as
"page views by device", with no key-mapping layer. `targetIndex` is recorded from the first click even
when a link has one target, so the A/B attribution key exists before there is anything to attribute.

**QR scans are a separate type, not a flag**, because "scans versus clicks" is the segmentation an
operator printing flyers always wants, and `event_type` is the indexed column.

### Reuse, don't clone

The six analytics readers share one clause that takes the event type,
defaulting to `page_view`, so links reuse all of
them:

| Question               | Endpoint                                                       |
| ---------------------- | -------------------------------------------------------------- |
| Click trend            | `GET /api/analytics/overview?event_type=link_click`            |
| Where clicks came from | `GET /api/analytics/referrers?event_type=link_click`           |
| Devices                | `GET /api/analytics/devices?event_type=link_click`             |
| Campaigns              | `GET /api/analytics/campaigns?event_type=link_click`           |
| Raw click log          | `GET /api/analytics/events?event_type=link_click&event_name=…` |

Adding `&event_name={slug}` narrows any of them to one link. No parallel query machinery exists to
keep in step.

### Privacy

Click events respect `app.analytics` being enabled, Do Not Track and Global Privacy Control (always honoured), and `excludedPaths` —
exactly as page views do. Recording visitor hashes, user agents and referrers for an operator who
never switched analytics on would be a privacy regression in the one feature whose whole premise is
that click data does not leak.

Visitor and session hashes reuse the existing derivation, so a click and the page view that follows it
attribute to the same visitor and can be joined later.

### Acceptance Criteria

| Spec ID                           | Criterion                                                                                                                                                                                                                                   | Status |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-LINKS-CLICK-EVENTS-001        | Resolving `/l/{slug}` records exactly one `link_click` event whose `event_name` is the slug                                                                                                                                                 | ✅     |
| APP-LINKS-CLICK-EVENTS-002        | The event's `properties` carry the merged UTM values, device, browser, OS and referrer                                                                                                                                                      | ✅     |
| APP-LINKS-CLICK-EVENTS-003        | A marked arrival records a `qr_scan`, not a `link_click`, and the marker is stripped before the destination sees it                                                                                                                         | ✅     |
| APP-LINKS-CLICK-EVENTS-004        | `targetIndex` is recorded even when the link declares a single destination                                                                                                                                                                  | ✅     |
| APP-LINKS-CLICK-EVENTS-005        | A visitor sending `DNT: 1` is not recorded, and is still redirected                                                                                                                                                                         | ✅     |
| APP-LINKS-CLICK-EVENTS-006        | A link redirects with no `analytics` block declared, recording nothing                                                                                                                                                                      | ✅     |
| APP-LINKS-CLICK-EVENTS-007        | Click events do NOT inflate page-view figures in the overview, pages or referrers reports                                                                                                                                                   | ✅     |
| APP-LINKS-CLICK-EVENTS-008        | `GET /api/analytics/overview?event_type=link_click` returns a click time series, page views untouched                                                                                                                                       | ✅     |
| APP-LINKS-CLICK-EVENTS-009        | `&event_name={slug}` narrows every reader to a single link                                                                                                                                                                                  | ✅     |
| APP-LINKS-CLICK-EVENTS-010        | Clicks and page views from one visitor share a visitor hash, on both dialects                                                                                                                                                               | ✅     |
| APP-LINKS-CLICK-EVENTS-012        | An unrecognised `event_type` returns an EMPTY result rather than an unfiltered one                                                                                                                                                          | ✅     |
| APP-LINKS-CLICK-EVENTS-013        | A visitor sending `Sec-GPC: 1` is never recorded, on every app, while every visitor is redirected                                                                                                                                           | ✅     |
| APP-LINKS-CLICK-EVENTS-014        | Under the audience-only profile, a click stores the slug, the target, the device and the destination without its query string, with no referrer or campaign and one identifier shared by every visitor, and still counts toward `maxClicks` | ✅     |
| APP-LINKS-CLICK-EVENTS-REGRESSION | Click, scan, DNT-suppressed, and analytics-disabled, read back through the existing readers                                                                                                                                                 | ✅     |

### Implementation References

- **Event types**: `src/domain/models/app/analytics/event-type.ts`
- **Port**: `src/application/ports/repositories/analytics/analytics-repository.ts` (`recordEvent`)
- **Readers**: `src/infrastructure/database/repositories/analytics/analytics-repository-live.ts`
- **Hashing**: `src/application/use-cases/analytics/visitor-hash.ts`

### Cross-references

- [Unified analytics events model](../analytics/unified-events-model.md) — the store and DEC-019
- [Lifecycle](lifecycle.md) — why `maxClicks` is bounded by retention
