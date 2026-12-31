# Links — Short Links, Click Analytics & QR Codes

> **Feature Area**: Links (`links` AppSchema block)
> **Persona**: Developer configuring an app; the operator-facing read API lives in
> [`as-business-admin/admin/links/`](../../as-business-admin/admin/links/catalog.md) and the console
> surface in [`admin/dashboard/links-data.md`](../../as-business-admin/admin/console/dashboard/links-data.md)

---

## Overview

An app that publishes anything eventually needs to know which of its links the audience actually
clicked. Reaching for Bitly, Dub or a Google-shortener replacement answers the question — and hands
the click data for a self-hosted app to a third-party redirector. For a platform whose reason to
exist is that the vendor is not in the data path, that is a hole rather than a convenience.

`links` closes it. Each entry declares a short link served at `/l/{slug}`, and every resolution is
recorded as a click event in the app's own analytics store, alongside its page views.

## The two rules this feature is built on

**One tracking store.** A click is written to exactly one place: a row in `system.analytics_events`.
There is no `link_clicks` table and no `clickCount` column. A counter and a `COUNT(*)` over the event
log inevitably diverge — Do Not Track, analytics disabled, retention purges — and shipping two
numbers that disagree is how an operator stops trusting both. `system.links` stores link
_definitions_ only.

**Reuse, don't clone.** The analytics readers already compute every aggregation a link dashboard
needs — time series, referrers, devices, campaigns, raw events. One
shared clause reads the event type, so links reuse all of them, with no second
aggregation path to keep in step. Property keys on a click event deliberately mirror a page view's
(`utmSource`, `deviceType`, `referrerDomain`), so no mapping layer is needed.

## How this differs from `redirects`

Both answer a URL before page resolution, so the boundary is stated rather than left to drift:

|          | `redirects`                            | `links`                                              |
| -------- | -------------------------------------- | ---------------------------------------------------- |
| Job      | Permanent URL migration — a page moved | A shareable, measurable campaign address             |
| Identity | A path pattern (`/old-page`)           | A named entity with a lifecycle                      |
| Status   | 301 — an SEO signal, cacheable forever | 302 with `Cache-Control: no-store`                   |
| Locale   | Inherits the request's language prefix | Deliberately locale-agnostic — one canonical address |
| Measured | No                                     | Yes — that is the point                              |

Neither absorbs the other. A cached 301 would silently defeat the click cap and the expiry window, so
a link cannot be a redirect; and giving every SEO migration rule a lifecycle and an analytics path
would burden the common case with machinery it never uses.

## `/l` is fixed, and reserved

The base path is `/l` by product decision — not configurable. One fixed, short, memorable prefix is
what makes a short link short, and a configurable one would fragment the analytics join key across
deployments.

The whole namespace is reserved: `sovrium validate` rejects any page, form or redirect declaring a
path under `/l`, because link routes are matched before all three and the collision would otherwise be
silent. The check runs whether or not any link is declared — otherwise a `/l/pricing` page would ship
working and break the day the first link was added, for a reason no diff explains.

## Stories

### Foundation

| #   | Story                                 | Summary                                                                    |
| --- | ------------------------------------- | -------------------------------------------------------------------------- |
| 1   | [Short links](short-links.md)         | `links[]` config, `/l/{slug}` resolution, the reserved namespace           |
| 2   | [Lifecycle](lifecycle.md)             | Activation window, click cap, disabled links, and what a dead link answers |
| 3   | [Campaign parameters](utm-builder.md) | Per-link `utm_*` appended at redirect time, and the merge precedence       |
| 4   | [Organisation](organisation.md)       | Title, tags and notes — the operator's filing system                       |
| 5   | [Click events](click-events.md)       | What a click records, and how it reuses the existing analytics pipeline    |
| 6   | [QR codes](qr-codes.md)               | The zero-dependency encoder and the public `/l/{slug}.svg` endpoint        |

### Advanced

| #   | Story                                               | Summary                                                        |
| --- | --------------------------------------------------- | -------------------------------------------------------------- |
| 7   | [Advanced routing](advanced-routing.md)             | Weighted rotation, targeting predicates, and the password gate |
| 8   | [On-page click tracking](on-page-click-tracking.md) | Outbound clicks on links a page already has                    |

### Not offered

- **Internal click tracking** duplicates `page_view` outright: the next
  page view records the same navigation. It would be the highest-volume event kind, for data the
  store already holds.

## Resolved design decisions

1. **A link is a record, not a route** ([DEC-084](../../decisions.md)). `/l/{slug}` is one fixed route
   with a database lookup, so minting a link changes rows, never the route table.
2. **Config-declared slugs are reserved.** A link minted in the console or by an automation can never
   shadow one — the mutation returns 409.
3. **Slugs are lowercase and dot-free.** Case-insensitive resolution with a 301 to canonical means one
   address per link. Dot-free is load-bearing: it makes `token.endsWith('.svg')` exact, so the QR
   route and the redirect route share one handler.
4. **`to` is sugar for a one-element `targets[]`**, normalised through `linkTargets()`. The two are
   mutually exclusive.
5. **`maxClicks` is retention-bounded and best-effort.** The honest price of one tracking store; see
   [Lifecycle](lifecycle.md).

## Coverage summary

| Story               | Status |
| ------------------- | ------ |
| Short links         | ✅     |
| Lifecycle           | ✅     |
| Campaign parameters | ✅     |
| Organisation        | ✅     |
| Click events        | ✅     |
| QR codes            | ✅     |
| Advanced routing    | ✅     |
| On-page clicks      | ✅     |

The operator-facing half — [the catalog API](../../as-business-admin/admin/links/catalog.md) and
[the console surface](../../as-business-admin/admin/console/dashboard/links-data.md) — is specified alongside it.
