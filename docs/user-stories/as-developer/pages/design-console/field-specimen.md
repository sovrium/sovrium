# Field-Specimen Page Component

> **Feature Area**: Pages — the component that draws a table FIELD type
> **Schema**: `src/domain/models/app/pages/components/component-types/specialty/field-specimen.ts`
> **E2E Specs**: `specs/pages/design-console/field-specimen.spec.ts`
> **Decision**: ADR-024 (the design system this component describes)

---

## Overview

`specimen`, `swatch` and the design-boundary and stage `card` variants all describe the COMPONENT half of a Sovrium design system. `field-specimen` describes the other half: a table **field type**, drawn as the control an author's record form will actually show for it.

### It is a public type, not console furniture

`field-specimen`, like `specimen`, is a public component type: any app may declare it to draw its own design system.

It answers a different question from `record-field`: `record-field` draws ONE field OF the record its page is bound to, where a `field-specimen` draws the control a field TYPE gets, bound to no record at all.

### Why it is a type of its own, not a second vocabulary on `specimen.subject`

A field type has no component, no config literal to print, no variant axis, no size axis and no state vocabulary. Folding it into `specimen` would put four permanently meaningless members on that node, make `type` optional so a second XOR could exclude it, and need three decode rules to say that half the struct is unreachable in one of its two modes. A sibling type says the same thing with none of that.

### The fidelity claim is the point, and `toBeVisible` is not

A field type has THREE drawing surfaces, and `src/presentation/design/field-type-behavior.ts` says in terms that they _"legitimately differ"_. So a specimen cannot claim to show "the" rendering of a field type; it shows ONE named surface's control. What keeps that honest is the comparison against a REAL crud-form on the same instance, per type — a specimen that rendered an empty `div` passes a visibility assertion and documents nothing.

The same reason drives the `deferred` marker: where the surface has no exact control yet, the specimen says so rather than drawing an approximation and letting a reader believe it.

### It hosts a control, and offers no way to submit it

The drawn control is a real one, and a documentation page must not be a write path. The specimen hosts it directly — no `form`, no submit affordance — so the page can be read by anyone who can read the page without becoming an accidental editor of anything.

### What a field-types page looks like

```yaml
type: field-specimen
fieldType: single-line-text
label: Single line text
compact: false
```

> The key is `fieldType`, not `field`.

---

## US-PAGES-DESIGN-CONSOLE-FIELD-SPECIMEN: Showing What Each Field Type Looks Like

**As a** developer or operator documenting a Sovrium app's design system,
**I want to** draw one field type as the control a record form really shows for it,
**so that** a team choosing a field type sees the control instead of reading its name — and so the page cannot quietly drift away from the form, because the drawn control is compared against the real one rather than hand-built beside it.

### Acceptance Criteria

| Spec ID                         | Criterion                                                                                      | Status |
| ------------------------------- | ---------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-DESIGN-PRIMITIVES-027 | The control a field type gets should be drawn, anchored on a name derived from the type        | ✅     |
| APP-PAGES-DESIGN-PRIMITIVES-028 | Each field type should be drawn with the same control the real crud-form draws                 | ✅     |
| APP-PAGES-DESIGN-PRIMITIVES-029 | The control should be hosted directly, with no form and no way to submit it                    | ✅     |
| APP-PAGES-DESIGN-PRIMITIVES-030 | A DEFERRED control should be reported as deferred rather than claiming exactness               | ✅     |
| APP-PAGES-DESIGN-PRIMITIVES-031 | The per-control caption should be suppressed under `compact`, and the fidelity marker never is | ✅     |

### Implementation References

- **The type**: `field-specimen.ts` under `src/domain/models/app/pages/components/component-types/specialty/`, registered in that directory's barrel and in the hand-written `ComponentTypeSchema` mirror.
- **The expansion**: `src/presentation/render/resolve/field-specimen-resolver.ts`. It replaces the node with a `customHTML` component, and keeps the author's own `props`: a `data-testid`, an `id` or an `aria-label` written on a specimen reaches the page.
- **The catalogue it reads**: `src/domain/models/app/tables/fields/field-types/catalog.ts`.
- **The surface it must match**: `src/presentation/design/field-type-behavior.ts` — the three drawing surfaces, and the statement that they legitimately differ.

### Why this story is separate from `US-PAGES-DESIGN-CONSOLE-PRIMITIVES`

Every type in that story draws a COMPONENT, and this one draws a FIELD — a different catalogue, a different fidelity oracle, and the only one whose correctness is defined by agreement with another rendering surface rather than by its own output.
