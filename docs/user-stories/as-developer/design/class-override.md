# Author Class Overrides, Class-List Validation and Density

> **Feature Area**: Design — what an author's `className` may say, and whether it wins
> **Schema**: `src/domain/models/app/tailwind-class-list.ts` (what a class list may carry), `src/domain/models/app/components/props.ts` (where it is enforced), `src/domain/models/app/design/density.ts` (`design.density`), `src/domain/models/app/design/design-validation.ts` (`byZone` resolves against the zone map)
> **E2E Specs**: `specs/design/class-override.spec.ts`
> **Decision**: [DEC-086](../../decisions.md), amended by [DEC-1543 A1](../../decisions.md)

---

## Overview

Sovrium's components ship with recipe classes — a button is `h-8 px-3 py-1.5` before the
author says anything. The author's own `className` is the escape hatch from those defaults,
and this story states what that escape hatch guarantees.

### 1. The author's class wins

Two classes setting the same CSS property produce two live rules of equal specificity, and
the winner is decided by **the order Tailwind emits them in the stylesheet**, not by their
order in the `class` attribute. Every merge site therefore goes through `resolveClasses`,
which drops the recipe class an author class replaces: the button recipe
`h-8 px-3 py-1.5 text-sm rounded-md` with the author's `p-8` gives
`h-8 text-sm rounded-md p-8`.

### 2. A class list fetches nothing

A class list is a styling field, so one that makes a request is refused:

```yaml
components:
  - type: button
    props:
      className: 'bg-[url(https://tracker.example/pixel.png)]'
```

Such a class is an outbound request to a third party, declared in a
styling field, issued on every render, and invisible to anyone reading the page config for
what it looks like. These CSS constructs do this or something equally out of place inside an
arbitrary value: `url(`, `image-set(`, `attr(`, `expression(` and `@import`.

Arbitrary values themselves stay legal, deliberately — `bg-[oklch(0.5_0.1_250)]` and
`text-(length:--sv-density-text)` are the reason the syntax exists, and the second is how a
recipe reads a density token at all.

The rule reads the class as written, so it holds only if what is written is what the browser
reads. A class may not hold a backslash, a double
quote, a semicolon, a brace or a control character anywhere: none of them belongs in a class
name, and each can make the stylesheet say something other than what the config says.
The refused functions are every one that loads or draws another resource: `url(`,
`src(`, `image(`, `image-set(`, `cross-fade(` and `element(`, beside `attr(`, `expression(`
and `@import`, in any letter case. The rule holds on every class list a config can write: a
page node's `className` or `class` at any depth of its props, `classes` and
`design.components`, a static table column, a list entry's metadata and a form's classes. A
form keeps its one widening, `url()` with a path on the app's own site. The stylesheet
compiler also drops any class that breaks the rule, whatever key it came from, so a class
the schema never sees cannot reach the stylesheet either.

### 3. Density is the author's to set

Density is how tightly a surface packs its rows, controls and text.

`design.density` declares three named steps — `compact`, `cozy`, `roomy` — each carrying all
four dimensions independently, optionally assigned per zone. A single scale factor was
rejected: it cannot express that a row tightens faster than its text does, which is the
whole thing a density ladder is for.

### Two schema shapes that are not arbitrary

**`steps` is a closed Struct.** A typo'd `cosy` is reported BY NAME. Effect v4's
`Schema.Record` **silently DROPS** an entry whose key fails the key schema — no error under
any option — which is why `design.colorRoles` and `design.components` need a second
validation pass. A step set is enumerable, so the trap is made inexpressible instead of
worked around.

**`byZone` keys are plain strings, checked elsewhere.** Zone names are the author's own and
cannot be enumerated, so a key schema would silently delete a mistyped entry. The keys are
cross-validated against `design.zones[].zone` in `design-validation.ts` — which is strictly
stronger than a pattern anyway, because it requires the name to RESOLVE. The rule runs
**after** the zone rules: with a zone map that is itself ambiguous, an "unknown zone"
message would send the author to the wrong line.

**`floors` is a publication echo, not a control.** `controlH: 24` and `hit: 44` are
accessibility commitments (WCAG 2.2 § 2.5.8). Both members are pinned `Schema.Literal`s, so
declaring one restates the guarantee and lowering one is a decode error — the floor is
inexpressible to break rather than merely discouraged. Leaving the numbers only in `src/`
was rejected because an author tuning `steps.compact` down needs to SEE them, and a floor
visible only in the renderer's source appears in neither `sovrium schema`, the published
JSON Schema, nor the design-system export. A plain `Schema.Number` was rejected because a
lowerable floor is not a floor. **No consumer reads the field** — renderers read the exported
`DENSITY_FLOORS` constant, and omission is identical to declaration.

---

## US-DESIGN-CLASS-OVERRIDE: Author Class Overrides, Class-List Validation and Density

**As a** developer configuring a Sovrium app,
**I want to** have my `className` actually beat the component's recipe, be refused when it
declares something that is not styling, and set density in config,
**so that** styling a component is a decision I make in my config rather than one I discover
I cannot make without forking `src/`.

### Configuration

```yaml
design:
  density:
    steps:
      compact: { rowY: '5px', controlH: '36px', buttonH: '28px', gap: '7px', text: '11px' }
      cozy: { rowY: '8px', controlH: '40px', buttonH: '32px', gap: '10px', text: '0.8125rem' }
      roomy: { rowY: '12px', controlH: '44px', buttonH: '36px', gap: '14px', text: '0.875rem' }
    byZone:
      product: compact
      marketing: roomy
    # Declarable, unchangeable, and read by nothing — see "floors is a
    # publication echo" above. Omitting the block is identical.
    floors:
      controlH: 24
      hit: 44
  zones:
    - { pattern: '/admin/*', zone: product }
    - { pattern: 'everything else', zone: marketing }

pages:
  - name: home
    path: /
    meta: { lang: en-US, title: Home, description: Home page }
    components:
      # `p-8` wins over the recipe's `px-3 py-1.5`
      - { type: button, props: { className: 'p-8' }, children: ['Save'] }
      # Recipe default — the control the spec compares against
      - { type: button, children: ['Cancel'] }
```

### Acceptance Criteria

| Spec ID                              | Criterion                                                                                                                                                                                                                                                                                                                        | Status |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-DESIGN-CLASS-OVERRIDE-001        | A declared `className` beats the recipe for the same CSS property, and the recipe still applies otherwise                                                                                                                                                                                                                        | ✅     |
| APP-DESIGN-CLASS-OVERRIDE-002        | A `className` carrying `url(` inside an arbitrary value is refused at boot, naming the token                                                                                                                                                                                                                                     | ✅     |
| APP-DESIGN-CLASS-OVERRIDE-003        | A `design.density` ladder boots and serves; a `byZone` key naming no declared zone is refused                                                                                                                                                                                                                                    | ✅     |
| APP-DESIGN-CLASS-OVERRIDE-004        | A class holding a backslash, a semicolon, a brace or a control character, or a double quote anywhere but around an attribute selector's value, is refused at boot, naming the character and its place in the class, wherever the class list is written, while single quotes, brackets and a quoted attribute value stay accepted | ✅     |
| APP-DESIGN-CLASS-OVERRIDE-005        | An arbitrary value calling a function that loads or draws another resource (`url(`, `src(`, `image(`, `image-set(`, `cross-fade(`, `element(`) is refused at boot in any letter case, on a page node, a static table column, a list entry and a form part alike                                                                  | ✅     |
| APP-DESIGN-CLASS-OVERRIDE-REGRESSION | An author overrides a recipe class, declares a density, and is refused for both otherwise-silent mistakes                                                                                                                                                                                                                        | ✅     |

### Implementation References

- **Merge primitive**: `src/presentation/design/resolve-classes.ts`. It lives in the presentation layer because the domain may not import `tailwind-merge`.
- **Class-list schema**: `src/domain/models/app/tailwind-class-list.ts` exports both the schema and `validateTailwindClassList`, a plain predicate. Two callers need the SAME message, and one of them cannot use a schema (see below).
- **Enforcement point**: `ComponentPropsSchema` (`components/props.ts`) carries a RECORD-level `Schema.check`. `Schema.Record` has one value schema and no per-key slot, so the only place that can see the key alongside its value is a filter over the decoded record. Both `className` and `class` are checked — validating only the documented spelling would leave the habitual one as the escape hatch.
- **Annotation before check**: the `Schema.annotate` is piped BEFORE the `Schema.check` on both the class-list schema and `ComponentPropsSchema`. Reversed, the annotation lands on the check and the emitted JSON Schema loses its `title` and `description` — the same ordering trap recorded at `pages/index.ts:55-57`.
- **Density registration**: `design.density` in `design/index.ts`.
- **Cross-key rule**: `validateDensityZoneReferences` in `design-validation.ts`, bundled into the LAST existing `Schema.check` in `src/domain/models/app/index.ts` like every sibling rule — that file already carries ~17 chained filters, and each additional link pushes TypeScript's deep-instantiation depth over the limit and collapses `App` to `never`.

---

## Coverage Summary

| User Story               | Title                                                     | Status |
| ------------------------ | --------------------------------------------------------- | ------ |
| US-DESIGN-CLASS-OVERRIDE | Author Class Overrides, Class-List Validation and Density | ✅     |
