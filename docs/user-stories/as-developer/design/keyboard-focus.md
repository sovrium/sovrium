# Keyboard Focus Under a Design

> **Feature Area**: Design — the focus indicator a keyboard user relies on, once a design restyles the controls
> **Schema**: `src/domain/models/app/design/components.ts` (`design.components`, the `focusVisible` state)
> **E2E Specs**: `specs/design/keyboard-focus.spec.ts`
> **Decision**: [DEC-1829, Amendment 1](../../decisions.md)

---

## Overview

A design may draw its own keyboard outline on a link or a button (`US-DESIGN-DESIGN-COMPONENTS`,
`APP-DESIGN-COMPONENTS-044`). That outline then replaces the engine's focus ring, so a focused
control shows one mark rather than two. This story holds the other side of that trade: the ring
leaves only when the outline can be seen, and it shows the moment focus lands.

The class list
alone decides whether an outline can be seen. A transparent or see-through colour, a zero
width, a bare `outline-none` beside a keyboard width, or a removal under another variant hides
it, and the ring stays. Two cases the class list cannot judge stay the author's choice, and the
manual says so: an outline in the colour of the surface under it, and a type the engine puts
no floor on.

Out of scope: the ring's colour contrast against the page; a list option's highlight, which
marks the row the arrow keys are on rather than keyboard focus.

---

## US-DESIGN-KEYBOARD-FOCUS: Focus stays visible whatever the design says

**As a** developer,
**I want to** restyle the focus mark of my app's controls without a way to make it disappear,
**so that** a keyboard user always sees where focus is, the moment it lands.

### Configuration

```yaml
design:
  components:
    button:
      states:
        focusVisible: { root: outline-2 outline-offset-4 outline-solid outline-foreground }
```

### Acceptance Criteria

| Spec ID                              | Criterion                                                                                                                                                                                         | Status |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-DESIGN-KEYBOARD-FOCUS-001        | A keyboard user always sees where focus is, whatever the design entry: an outline an entry draws but something hides (a transparent colour, a bare `outline-none`) leaves the focus ring in place | ✅     |
| APP-DESIGN-KEYBOARD-FOCUS-002        | A button, a text input, a text area and a tab show their full focus ring the moment a keyboard user reaches them, with no fade-in                                                                 | ✅     |
| APP-DESIGN-KEYBOARD-FOCUS-REGRESSION | A keyboard user tabs through controls whose design outlines cannot be seen, and through an order form, and always sees the full ring at once                                                      | ✅     |

### Implementation References

- **The check**: `drawsFocusOutline` in `src/presentation/design/focus-outline.ts`, read by `floorGivingWayTo` in `src/presentation/design/component-floor.ts`.
- **The ring at once**: the base focus rule in `src/infrastructure/css/theme/theme-layer-generators.ts` zeroes the transition duration while a button, a link or a `role=button` holds keyboard focus.

| User Story               | Title                                        | Status |
| ------------------------ | -------------------------------------------- | ------ |
| US-DESIGN-KEYBOARD-FOCUS | Focus stays visible whatever the design says | ✅     |
