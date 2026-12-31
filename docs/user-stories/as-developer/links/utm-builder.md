# Campaign Parameters

> **Feature Area**: Links - Per-link `utm_*` parameters
> **Schema**: `src/domain/models/app/links/utm.ts`
> **E2E Specs**: `specs/links/utm-builder.spec.ts`

---

## Overview

Campaign attribution normally means hand-writing `?utm_source=linkedin&utm_medium=social&…` onto
every destination — long, easy to mistype, and impossible to correct once shared. Declaring the
parameters on the _link_ instead means the short URL stays short and the tagging is fixed in one place.

The real payoff is that it costs nothing to read: a click carries the same `utmCampaign` key a page
view carries, so the existing campaign report groups both with no mapping layer.

---

## US-LINKS-UTM-BUILDER: Tag a link's campaign once, in one place

**As a** developer sharing the same destination across several channels,
**I want to** declare the campaign parameters on each link rather than in its destination,
**so that** the shared URL stays short, the tagging cannot be mistyped by whoever shares it, and every
channel shows up separately in the campaign report I already have.

### Configuration

```yaml
links:
  - slug: li-launch
    to: https://example.com/pricing
    utm:
      source: linkedin
      medium: social
      campaign: q3-launch

  - slug: nl-launch
    to: https://example.com/pricing
    utm:
      source: newsletter
      medium: email
      campaign: q3-launch
```

Both point at the same page; the campaign report separates them.

### Merge precedence

Three sources can set a `utm_*` parameter. The order is decided once and implemented once:

1. **The destination's own query string wins.** `to: 'https://x.com/?utm_source=partner'` is the most
   explicit statement of intent an author can make.
2. **The incoming request query is next.** `/l/deck?utm_source=linkedin` is a deliberate per-share
   override, and an incoming query is already carried onto the target.
3. **The `utm` block is last** — it is the default for shares that say nothing.

The `qr` marker parameter is stripped before forwarding, so it never reaches the destination.

### Acceptance Criteria

| Spec ID                          | Criterion                                                                                         | Status |
| -------------------------------- | ------------------------------------------------------------------------------------------------- | ------ |
| APP-LINKS-UTM-BUILDER-001        | Declared parameters are appended to a destination that carries no query string                    | ✅     |
| APP-LINKS-UTM-BUILDER-002        | They are merged into a destination that already has a query string, preserving its own parameters | ✅     |
| APP-LINKS-UTM-BUILDER-003        | A parameter the destination already sets wins over the declared one                               | ✅     |
| APP-LINKS-UTM-BUILDER-004        | An incoming request parameter overrides the declared one but not the destination's                | ✅     |
| APP-LINKS-UTM-BUILDER-005        | The recorded click event carries the merged values, not the declared ones                         | ✅     |
| APP-LINKS-UTM-BUILDER-006        | The campaign report groups link clicks alongside page views for the same campaign                 | ✅     |
| APP-LINKS-UTM-BUILDER-007        | `sovrium validate` rejects an empty `utm: {}` block rather than silently appending nothing        | ✅     |
| APP-LINKS-UTM-BUILDER-REGRESSION | Two links, one destination, two channels, separated in the campaign report                        | ✅     |

### Cross-references

- [Click events](click-events.md) — where the merged values are recorded

### Implementation References

- **Schema**: `src/domain/models/app/links/utm.ts` (`LinkUtmSchema`)
- **Merge**: `buildDestinationUrl()` in `src/domain/models/app/links/link-resolver.ts`
- **Campaign report**: `src/infrastructure/database/repositories/analytics/analytics-repository-live.ts` (`getCampaigns`)
