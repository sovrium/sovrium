# Advanced Link Routing

> **Feature Area**: Links - weighted rotation, targeting predicates and the password gate
> **Schema**: `src/domain/models/app/links/targets.ts`
> **E2E Specs**: `specs/links/advanced-routing.spec.ts`

---

## Overview

The resolver reduces a link to a candidate list and picks one. Advanced routing is
the _picking_: a weight, a predicate, and a gate.

All three answer real questions a single destination cannot: _which landing page converts better_,
_does this go to the App Store or Google Play_, and _can I share this outside the company without
sharing what it points at_.

---

## US-LINKS-ADVANCED-ROUTING: Send different visitors to different places, from one address

**As a** developer running an experiment or shipping to more than one platform,
**I want to** give a link several targets and have the resolver choose between them by weight or by
what it knows about the visitor,
**so that** one printed or shared address can serve an A/B test, a per-platform deep link, or a
region-specific page — without minting a link per case and losing the ability to compare them.

### Configuration

```yaml
links:
  # A/B test — three visitors in four see variant A
  - slug: pricing
    targets:
      - { to: 'https://example.com/pricing-a', weight: 3 }
      - { to: 'https://example.com/pricing-b', weight: 1 }

  # Per-platform deep link, with a web fallback that matches nobody's predicate
  - slug: app
    targets:
      - { to: 'itms-apps://apps.apple.com/app/id123', when: { device: [mobile], os: [ios] } }
      - { to: 'market://details?id=com.example', when: { device: [mobile], os: [android] } }
      - { to: 'https://example.com/download' }

  # A link that can be shared without sharing where it goes
  - slug: board-deck
    to: 'https://example.com/deck.pdf'
    password: $env.BOARD_DECK_PASSWORD
```

### Weighted rotation

Weights are relative, not percentages — `3` and `1` is the same split as `75` and `25`, and adding a
third target does not require rewriting the first two. A target with no weight counts as `1`.

The chosen index is recorded on the click event as `targetIndex`, which is written
**even for single-destination links**. That is what makes an A/B report readable
back through data that predates the experiment.

### Targeting predicates

| Predicate  | Source                                            | Notes                                                          |
| ---------- | ------------------------------------------------- | -------------------------------------------------------------- |
| `device`   | the user agent, via the existing `parseUserAgent` | Already in the request path for the click event, so it is free |
| `os`       | the same                                          |                                                                |
| `language` | `Accept-Language`                                 |                                                                |
| `country`  | **a reverse-proxy header only** — see below       |                                                                |

**Geo has no data source in a self-hosted deployment, and pretending otherwise would be the worst
outcome here.** There is no IP database, and adding one breaks the zero-dependency rule. Country can
only come from a header a proxy in front of the app sets (`cf-ipcountry`, `x-vercel-ip-country`,
`x-country-code`). When no such header is present the country predicate **does not match**, and the
visitor falls through to the predicate-free default.

That failure direction is deliberate: **fail open, never closed.** A geo rule that silently matched
everything would send every visitor to a regional page; one that failed closed would 404 an audience
the operator never meant to exclude. Falling through to the default is the only behaviour that is
wrong in a _visible_ way — the operator sees everyone landing on the default and goes looking.

**At least one target must carry no `when`.** Validation rejects a link whose every target is
predicated, because a visitor matching none of them would have nowhere to go — and that visitor is
exactly the one nobody tested.

### The password gate

`password` puts an interstitial between the click and the destination. It is for the case where the
_address_ is shareable but the _contents_ are not: a board deck, a pre-release page, a client
handover.

**In config it must be `$env.`-prefixed.** A literal password in `app.links[]` would be committed to
git, reviewed in a pull request, and mirrored to any public remote. The codebase already treats
`$env.` as the runtime-resolved marker, so this reuses an existing convention rather than inventing a
rule. Links minted at runtime store a **hash**, never plaintext, and no admin endpoint ever emits
either ([DEC-084](../../decisions.md) D5).

A gated link still records its click — the interstitial is between the visitor and the destination,
not between the visitor and the measurement.

### Resolution order

Stated once, because every combination has to have one answer:

1. Lifecycle — a dead link is dead before anything else is considered
2. Password — an ungated visitor never learns the destination
3. Predicates — filter the candidate list
4. Weight — pick among whatever survived

### Acceptance Criteria

| Spec ID                                 | Criterion                                                                                                                                                              | Status |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-LINKS-ADVANCED-ROUTING-001          | A weighted rotation distributes across targets in roughly the declared ratio                                                                                           | ✅     |
| APP-LINKS-ADVANCED-ROUTING-002          | Every resolution records the chosen `targetIndex` on its click event                                                                                                   | ✅     |
| APP-LINKS-ADVANCED-ROUTING-003          | A target with no weight participates as weight 1                                                                                                                       | ✅     |
| APP-LINKS-ADVANCED-ROUTING-004          | A `device` predicate routes by device class: a mobile user agent reaches its own target while a desktop one falls through to the default                               | ✅     |
| APP-LINKS-ADVANCED-ROUTING-005          | An `os` predicate distinguishes iOS from Android on the same device class                                                                                              | ✅     |
| APP-LINKS-ADVANCED-ROUTING-006          | A `language` predicate matches on `Accept-Language`                                                                                                                    | ✅     |
| APP-LINKS-ADVANCED-ROUTING-007          | A `country` predicate matches when a proxy header supplies the country                                                                                                 | ✅     |
| APP-LINKS-ADVANCED-ROUTING-008          | With NO country header present the predicate does not match and the default serves (fail open)                                                                         | ✅     |
| APP-LINKS-ADVANCED-ROUTING-009          | A more specific predicate is preferred over a less specific one: a target matching device AND os wins over one matching device alone                                   | ✅     |
| APP-LINKS-ADVANCED-ROUTING-010          | `sovrium validate` rejects a link whose every target carries a `when`                                                                                                  | ✅     |
| APP-LINKS-ADVANCED-ROUTING-011          | A gated link answers an interstitial rather than redirecting, until the password is supplied                                                                           | ✅     |
| APP-LINKS-ADVANCED-ROUTING-012          | A correct password redirects and records the click; a wrong one does neither                                                                                           | ✅     |
| APP-LINKS-ADVANCED-ROUTING-013          | `sovrium validate` rejects a literal (non-`$env.`) password in config                                                                                                  | ✅     |
| APP-LINKS-ADVANCED-ROUTING-014          | Lifecycle applies before the password gate: an expired gated link answers 410 without prompting for a password                                                         | ✅     |
| APP-LINKS-ADVANCED-ROUTING-015          | A password submitted to a gated link whose body never finishes arriving is answered within the API deadline and its connection closed, however steadily the bytes come | ✅     |
| APP-LINKS-ADVANCED-ROUTING-REGRESSION   | One address serving an experiment, a per-platform deep link and a gated document                                                                                       | ✅     |
| APP-LINKS-ADVANCED-ROUTING-REGRESSION-2 | The target list these criteria build on decodes: weights, a single-element list, an unweighted target, and a refused zero weight                                       | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/links/targets.ts` — `when` sits beside `to` and `weight`
- **Resolver**: `src/domain/models/app/links/link-resolver.ts` — the filter and pick steps
- **Device/OS**: `src/application/use-cases/analytics/ua-parser.ts`

### Cross-References

- [Short links](short-links.md) — why `targets[]` exists
- [Variant analytics](../../as-business-admin/admin/links/variants.md) — reading the split back
