# ADR 032: `oklch()` is a Colour VALUE; `var()` and `color-mix()` are References and Stay Refused

**Status**: Accepted
**Date**: 2026-09-06
**Decision Makers**: Founder
**Related**: [Restraint as the Design Default (ADR-024)](./024-restraint-as-the-design-default.md), [Native Admin Dashboard as a Read-Only Operational Data Console (ADR-022)](./022-admin-dashboard-operational-data-console.md), [The Admin Console as a First-Class Embedded App (ADR-033)](./033-apps-admin-first-class-embedded-app.md)

---

## Context

`ColorValueSchema` (`src/domain/models/app/design/colors.ts`) is the one predicate
every colour in a Sovrium config passes through — `theme.colors`,
`theme.darkColors`, `design.ramps[]`, `design.colorRoles[].value`. Until 2026-09
it admitted hex, `rgb(a)` and `hsl(a)` and nothing else.

That was survivable while the platform's own default palette lived as CSS text
in `src/`, and it stopped being survivable when the default became DATA. The
default is written in `oklch()`: the neutral and semantic ramps of the v1 token
layer are `oklch()` literals, and the whole point of the source-of-truth flip
([ADR-033](./033-apps-admin-first-class-embedded-app.md)) is that the default
should be expressible in the same config surface an operator writes. **A schema
that cannot express the platform's own colours cannot become the home for them.**

Measured on 2026-09-05, before the change, against the 306 value declarations of
the default design source: **175 colour declarations (87%) were refused** — 25
`oklch()` literals and 150 `var()` fallback chains. Two different problems wearing
one error message, and conflating them is how a schema acquires an escape hatch.

## Decision

**D1 — `oklch()` is admitted as a colour VALUE.** The accepted set becomes
`#RRGGBB` / `#RRGGBBAA` / `rgb(` / `rgba(` / `hsl(` / `hsla(` / `oklch(`. Read the
pattern off `ColorValueSchema`, not off this paragraph.

**D2 — `var(…)` and `color-mix(…)` stay REFUSED, permanently, and not because
they are new.** They are **references**, not values:

- `var(--x)` resolves against whatever the cascade holds at the point of use, so
  two surfaces reading one token may legitimately paint different colours.
  Nothing that reads a config can resolve it: not the contrast checker, not the
  DTCG export, not the design-system document handed to an agent. Each would
  have to guess, or file the token as unmappable.
- `color-mix()` is the same problem with arithmetic on top — its operands are
  usually `var()`s and its result is knowable only in a browser.

**D3 — "this role follows that ramp step" is written as a reference the schema
can READ.** `design.colorRoles[role].value` takes a ramp step (`neutral-950`) or
a literal. The `var()` fallback chains the emitted CSS carries are **derived** by
`scripts/build/generate-default-design.ts` from those references; they are never
authored. That is the whole substitution: the thing an author wanted `var()` for
now has a typed home, so refusing `var()` costs nothing it used to buy.

## Rationale

**Why `oklch()` and not "any CSS colour function".** `oklch()` is the only
widely-shipped space in which a ramp can be retuned by lightness without the hue
shifting underneath, which is most of what makes a ramp a ramp. Every browser
Sovrium targets has supported it since 2023. It is also, concretely, what the
default is already written in — so admitting it is closing a gap between the
schema and the platform rather than adding a capability.

**Why the refusal is about resolvability, not about CSS.** The test a future
proposal should apply is not "is this valid CSS?" but **"can a reader of the
config alone say what colour this is?"** A hex answers yes. An `oklch()` answers
yes. A `var()` answers "it depends on the page", which is a different kind of
answer and the reason four consumers downstream would each have to invent a
policy for it.

**Why the message names this ADR.** The refusal is the surprising half, and an
author hitting it is entitled to the reasoning rather than a pattern. The
`ColorValueSchema` message therefore ends "See ADR-032", and
`specs/design/design-components.spec.ts` asserts that string is in the thrown
error — so the citation cannot silently rot into a dangling reference.

## Consequences

### Positive

- The default palette's 25 `oklch()` literals decode. The default became
  expressible as config data, which is the precondition
  [ADR-033](./033-apps-admin-first-class-embedded-app.md) needed.
- An operator retuning a ramp gets perceptual lightness steps for free.
- The one remaining refusal is now a single, statable rule with a substitute,
  rather than a list of allowed function names.

### Negative / Risks

- `oklch()` values are harder to eyeball in review than hex. Mitigated by ramps
  being ordered ladders: a step out of place shows up as a lightness that does
  not sit between its neighbours.
- The refusal is a real constraint for an author porting a stylesheet that leans
  on `var()`. The substitute (`design.colorRoles[].value`) covers the case the
  default itself needed; a case it does not cover is a schema gap and should
  arrive as one, not as a widened predicate.

### Reversal cost

Low for D1 (a pattern), high for D2 — admitting `var()` would make every
downstream consumer of a colour (contrast checking, DTCG export, the
design-system document, the JSON Schema) tri-state, and there is no reader that
can be written once and be right.

## Alternatives Rejected

**Admit `var()` and let consumers skip what they cannot resolve.** This was the
status quo ante in a different form: the old Design Token Drift gate SKIPPED any
theme-layer value starting with `var(`, and that skip is exactly what hid the
nineteen island-fallback divergences frozen as `DEFAULT_ISLAND_FALLBACKS` until
the source existed. A value class every reader is allowed to ignore is a value
class nothing checks.

**Admit every CSS colour function.** `color-mix()` cannot be resolved without a
browser; `light-dark()` encodes two values in one field the schema models as one.
Both are the D2 problem, not a longer allow-list.

## References

- `src/domain/models/app/design/colors.ts` — `ColorValueSchema` and the message
- `src/domain/models/app/design/color-roles.ts` — `RoleValueSchema`, the substitute
- `specs/design/design-components.spec.ts` — asserts the refusal names this ADR
- `docs/user-stories/as-developer/design/design-components.md` — `APP-DESIGN-COMPONENTS-006`

## Decision Date

2026-09-06

## Decision Makers

- Founder (solo)

## Review Date

2027-03-06 (6 months)
