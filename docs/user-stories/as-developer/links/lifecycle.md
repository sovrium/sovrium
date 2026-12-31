# Link Lifecycle

> **Feature Area**: Links - Activation window, click cap and disabled links
> **Schema**: `src/domain/models/app/links/lifecycle.ts`
> **E2E Specs**: `specs/links/lifecycle.spec.ts`

---

## Overview

A campaign link that outlives its campaign is a small but real liability: it keeps sending people to a
sold-out offer, an expired price, or a page since repurposed for something else. Print makes it worse
— a flyer cannot be recalled.

`lifecycle` bounds a link in three independent ways: a time window, a click cap, and an explicit kill
switch. All are optional; by default a link is live forever and uncapped.

---

## US-LINKS-LIFECYCLE: Bound a link so it cannot outlive its campaign

**As a** developer running a time-boxed or volume-limited campaign,
**I want to** declare when a link starts working, when it stops, and how many clicks it accepts,
**so that** an expired offer stops being reachable without my having to remember to remove it, and a
printed link that outlives its campaign lands somewhere sensible instead of on a dead page.

### Configuration

```yaml
links:
  - slug: summer-sale
    to: https://example.com/sale
    lifecycle:
      validFrom: 2026-06-01T00:00:00Z
      validUntil: 2026-08-31T23:59:59Z
      maxClicks: 5000
      expiredTo: https://example.com/campaign-ended

  - slug: retired-offer
    to: https://example.com/offer
    lifecycle:
      enabled: false
```

### What a dead link answers

A link that is disabled, outside its window, or past its cap answers **`410 Gone`** — not 404. The URL
genuinely did exist, and 410 is the truthful answer: it tells a crawler to drop the URL and tells a
human that the thing expired rather than that they mistyped it.

`expiredTo` opts into a redirect instead. That is the important case for print: the flyer is already
in the world, so sending the scan to a "this campaign has ended" page beats a dead end.

### `maxClicks` — two properties, documented rather than discovered

Clicks are recorded in exactly one place, `system.analytics_events`, and the cap is a count over that
store. Two consequences follow, and both are the deliberate price of having **one** tracking store
rather than a counter column that drifts from the log it duplicates:

1. **The cap counts clicks within the analytics retention window** (365 days by default). A link that
   outlives retention receives a fresh budget. In practice a capped link is a campaign link that
   expires well inside a year, so this is a stated bound rather than a live defect.
2. **Enforcement is best-effort under burst.** Counting and then deciding is not atomic, so
   simultaneous clicks may overshoot the cap by a small number. For a marketing click cap, "stops at
   about N" is the correct product semantic.

If exact, retention-independent capping is ever needed, adding a counter column is a deliberate
decision recorded in [DEC-084](../../decisions.md) — not an optimisation to be made locally.

### Config wins over the console

A link declared `enabled: false` in config **cannot be re-enabled from the admin console**. The
operational overlay may only ever be _more_ restrictive than the config file, never less — otherwise
the console would be overruling a reviewed file, which is config mutation wearing a data-shaped
disguise. Disabling a config-declared link from the console _is_ allowed: it is the incident lever for
a link leaking somewhere it should not, and it needs to work at 03:00 without a redeploy.

### Validation errors (illustrative messages)

| Error                                  | Why it is rejected                                                                     |
| -------------------------------------- | -------------------------------------------------------------------------------------- |
| `validFrom` at or after `validUntil`   | As written the link is never live — almost certainly a typo, never an intention.       |
| Unparseable `validFrom` / `validUntil` | An unparseable bound would be silently ignored at runtime, leaving the link unbounded. |
| `maxClicks` of zero or below           | "Never resolves" is what `enabled: false` says, more clearly.                          |
| Fractional `maxClicks`                 | A click is a whole event.                                                              |
| `expiredTo` pointing at `/l/…`         | The chaining guard applies to the expired target too.                                  |

### Acceptance Criteria

| Spec ID                        | Criterion                                                                                | Status |
| ------------------------------ | ---------------------------------------------------------------------------------------- | ------ |
| APP-LINKS-LIFECYCLE-001        | A link before its `validFrom` answers 410 and records no click event                     | ✅     |
| APP-LINKS-LIFECYCLE-002        | A link after its `validUntil` answers 410                                                | ✅     |
| APP-LINKS-LIFECYCLE-003        | A link inside its window resolves normally                                               | ✅     |
| APP-LINKS-LIFECYCLE-004        | `enabled: false` answers 410 regardless of the window                                    | ✅     |
| APP-LINKS-LIFECYCLE-005        | A dead link with `expiredTo` answers 302 to that target instead of 410                   | ✅     |
| APP-LINKS-LIFECYCLE-006        | A link at its `maxClicks` stops resolving; the click that reaches the cap still succeeds | ✅     |
| APP-LINKS-LIFECYCLE-007        | `maxClicks` counts only that link's own clicks, not another link's                       | ✅     |
| APP-LINKS-LIFECYCLE-008        | `sovrium validate` rejects an inverted or equal activation window                        | ✅     |
| APP-LINKS-LIFECYCLE-009        | `sovrium validate` rejects an unparseable bound and a non-positive `maxClicks`           | ✅     |
| APP-LINKS-LIFECYCLE-REGRESSION | Not-yet-live → live → capped → expired-with-fallback, across one link's whole life       | ✅     |

### Cross-references

- [Short links](short-links.md) — resolution and the reserved namespace
- [Click events](click-events.md) — the store the cap counts over

### Implementation References

- **Schema**: `src/domain/models/app/links/lifecycle.ts` (`LinkLifecycleSchema`)
- **Resolver**: `src/domain/models/app/links/link-resolver.ts`
- **Cap enforcement**: counted over `system.analytics_events` — see [Click events](click-events.md)
