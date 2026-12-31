# Links Catalog API

> **Feature Area**: Admin - Links catalog (`GET /api/admin/links`, `GET /api/admin/links/:slug`)
> **Schema**: `src/domain/models/api/admin/links/`
> **E2E Specs**: `specs/admin/links/catalog.spec.ts`

---

## Overview

The catalog is the operator's index of every short link the instance serves — the ones declared in
`app.links[]` and the ones minted at runtime, in one list with a `source` badge telling them apart.

**It is the only read endpoint the Links console needs of its own.** Click metrics are read through the analytics endpoints that compute them — `/api/analytics/{overview,referrers,devices,campaigns,events}`
with `?event_type=link_click[&event_name={slug}]`. A `/api/admin/links/overview` would be a second
aggregation path over the same rows, and the two would eventually disagree ([DEC-084](../../../decisions.md) D6).

So this endpoint answers one question — _what links exist, and what state are they in?_ — and nothing
about how they are performing.

---

## US-ADMIN-LINKS-CATALOG: See every link the instance serves, and which ones I may change

**As a** Sovrium operator running an app that publishes links,
**I want to** list every short link with its destination, its state, and where it was declared,
**so that** I can find the one I am looking for in a population too large to remember, and tell at a
glance which links I can edit here and which live in a config file I have to change in git.

### API

```http
GET /api/admin/links?q=sale&tag=q3-launch&source=db&state=active&include_archived=false&limit=50
```

```json
{
  "items": [
    {
      "slug": "spring-promo",
      "shortUrl": "/l/spring-promo",
      "destination": "https://example.com/pricing",
      "title": "Spring promo",
      "tags": ["q3-launch"],
      "source": "config",
      "state": "active",
      "validFrom": null,
      "validUntil": "2026-08-31T23:59:59.000Z",
      "maxClicks": 5000,
      "_admin": { "lastModifiedBy": null, "deletedAt": null }
    }
  ],
  "nextCursor": null,
  "total": 37,
  "appliedQuery": "sale"
}
```

`GET /api/admin/links/:slug` returns the same row plus the full target list, the campaign parameters,
the operator notes, the expired-destination fallback, and `qrUrl`.

### Three shapes that are load-bearing

**`items` sits at the top level.** The generic table island reads `json[rowsKey]` as a plain key,
never a dotted path — a nested envelope binds to nothing.

**`appliedQuery` is echoed back.** Narrowing happens server-side, and the echo tells the grid not to
re-filter the page it was handed. Without it a client would filter a filtered page and
silently hide matches that live on the next one.

**`state` is derived by the resolver, not stored.** The same function the redirect handler uses
computes it, so the console can never report a state the resolver disagrees with — the rule that keeps
the automations catalog honest about pause state, applied here for the same reason. `scheduled` and
`expired` are kept distinct rather than collapsed into "inactive": they call for opposite actions.

### `source` decides what the console may offer

| `source` | Console offers                        | Why                                                                                                                                                                                                                    |
| -------- | ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `config` | View, analytics, QR, enable/disable   | The link is declared in a file the console may not write. Its mutation endpoints answer **409**, so no Edit or Delete affordance is painted — showing a control the backend refuses is a defect, not a cosmetic issue. |
| `db`     | Everything, including edit and delete | The link is a record.                                                                                                                                                                                                  |

Enable/disable works on **both**, because it is the incident lever: a link leaking into a phishing
campaign has to be killable in one click at 03:00 without a redeploy. It is asymmetric by design — the
overlay may only ever be _more_ restrictive than config, so a link declared `enabled: false` cannot be
re-enabled here.

### Redaction

No endpoint under `/api/admin/links/` emits a link `password` or any hash of one, for config or DB
links, ever. [DEC-084](../../../decisions.md) D5 makes that a **condition of the console's
authorisation**, not an implementation detail: the payload is the boundary the operator's browser,
proxy and error tracker all see, so masking in the UI would not be redaction.

### Acceptance Criteria

| Spec ID                        | Criterion                                                                                                                                                                                                                  | Status |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| ADMIN-LINKS-CATALOG-001        | `GET /api/admin/links` returns every declared link with `items` at the top level and a `total` count                                                                                                                       | ✅     |
| ADMIN-LINKS-CATALOG-002        | Config-declared links report `source: "config"`; runtime links report `source: "db"`; both in one list                                                                                                                     | ✅     |
| ADMIN-LINKS-CATALOG-003        | `state` matches what the redirect handler does: a scheduled, expired or exhausted link is labelled so                                                                                                                      | ✅     |
| ADMIN-LINKS-CATALOG-004        | `?q=` narrows server-side over slug, title and destination, and the response echoes `appliedQuery`                                                                                                                         | ✅     |
| ADMIN-LINKS-CATALOG-005        | `?tag=`, `?source=` and `?state=` each narrow the list                                                                                                                                                                     | ✅     |
| ADMIN-LINKS-CATALOG-006        | Archived links are absent by default and present under `?include_archived=true` with `_admin.deletedAt`                                                                                                                    | ✅     |
| ADMIN-LINKS-CATALOG-007        | The detail endpoint `GET /api/admin/links/:slug` returns the full definition: target list, campaign parameters, notes and `qrUrl`                                                                                          | ✅     |
| ADMIN-LINKS-CATALOG-008        | A link declared with the `to` shorthand reports a one-element `targets` list                                                                                                                                               | ✅     |
| ADMIN-LINKS-CATALOG-009        | An unknown slug returns 404 from the detail endpoint                                                                                                                                                                       | ✅     |
| ADMIN-LINKS-CATALOG-010        | No response carries a `password` or a hash of one, for either source                                                                                                                                                       | ✅     |
| ADMIN-LINKS-CATALOG-011        | A `member` and an anonymous caller both receive **404**, never 401 or 403 (S1 anti-enumeration)                                                                                                                            | ✅     |
| ADMIN-LINKS-CATALOG-012        | Every catalog row carries `clicks`, the clicks recorded for that link over the last 30 days: a click older than 30 days is not counted, a link nobody clicked reads 0, and one link's clicks never appear on another's row | ✅     |
| ADMIN-LINKS-CATALOG-013        | Under the default `audience-only` analytics profile, each row's `clicks` is rounded to the tens over the default window and over a window the caller names, and a link nobody clicked reads 0                              | ✅     |
| ADMIN-LINKS-CATALOG-REGRESSION | List, narrow, open one link, and confirm a config link is marked read-only and leaks no secret                                                                                                                             | ✅     |

### Implementation References

- **Contracts**: `src/domain/models/api/admin/links/{catalog,detail}.ts`
- **Route**: `src/presentation/api/admin/links-routes.ts`
- **Guards**: `requireAdminTier` on `/api/admin/links` **and** `/api/admin/links/*`, in both branches of
  `api-routes.ts` — the segment-less path needs its own gate because Hono's `/*` requires at least one segment

### Cross-References

- [Console surface](../console/dashboard/links-data.md) — the page these endpoints feed
- [Short links](../../../as-developer/links/short-links.md) — the config surface being projected
- [Click events](../../../as-developer/links/click-events.md) — where the metrics come from instead
