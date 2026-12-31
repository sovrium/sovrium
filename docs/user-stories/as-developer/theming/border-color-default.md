# Border Color Default

> **Feature Area**: Theming - the colour a plain `border` class paints in
> **Schema**: `src/domain/models/app/design/index.ts` (`colors.border`, `darkColors.border`)
> **E2E Specs**: `specs/theming/border-color-default.spec.ts`

---

## Overview

A card, a divider, a table cell — the most common border in an app is written as the bare Tailwind class `border`, with no colour class beside it. That class sets a width and a style and nothing else. The colour comes from whatever the page's base layer says a border is.

Tailwind v4's preflight resets `border-color` to `currentColor`, so unless something re-points it, a bare `border` paints in the element's **text** colour: a near-black frame around every card in light mode, a near-white one in dark mode. The theme carries a border token (`--color-border`, the `border-border` utility), and the base layer makes it the default: every element's border colour starts at the theme's border token, and an explicit colour class still wins.

**Competitive context**: shadcn/ui ships the same rule in its base layer (`* { @apply border-border }`), and Tailwind v3's own preflight defaulted borders to a neutral grey rather than to the text colour; v4 moved to `currentColor` and left the choice to the design system. Sovrium's design system makes that choice once, in the engine, so no app has to repeat it.

---

## US-THEMING-BORDER-COLOR-DEFAULT: Plain Borders Use the Theme's Border Colour

**As a** developer styling a Sovrium app,
**I want to** have a plain `border` class paint in the theme's border colour,
**so that** cards and dividers look like the design intends without a colour class on every element, and still follow the dark palette.

### Configuration

```yaml
design:
  colors:
    border: '#c8b99a'
  darkColors:
    border: '#3d5a80'
pages:
  - id: home
    name: home
    path: /
    components:
      - type: container
        props:
          className: border rounded p-4
        children:
          - type: text
            element: p
            content: A card drawn with a plain border class
```

### Acceptance Criteria

| Spec ID                     | Criterion                                                                                                  | Status |
| --------------------------- | ---------------------------------------------------------------------------------------------------------- | ------ |
| APP-THEME-BORDER-001        | An element with a plain `border` class paints its border in the theme's border colour, not its text colour | ✅     |
| APP-THEME-BORDER-002        | An explicit border colour class, such as `border-foreground`, still wins over the default                  | ✅     |
| APP-THEME-BORDER-003        | In dark mode a plain `border` paints in the dark palette's border colour                                   | ✅     |
| APP-THEME-BORDER-REGRESSION | Plain borders follow the theme's border colour in both schemes and yield to explicit classes               | ✅     |

### Implementation References

- **Base layer**: `src/infrastructure/css/theme/theme-layer-generators.ts` — `generateBaseLayer` emits `*, ::before, ::after { border-color: var(--color-border) }` inside `@layer base`, so any utility (which lives in the later utilities layer) still beats it.
- **Token**: `--color-border` is always registered (`var(--sv-border)` in zero-config), re-pointed by `design.colors.border` and, in dark mode, by `design.darkColors.border` or the platform's dark cascade.

---

## Coverage Summary

| User Story                      | Title                                       | Spec Count | Status   |
| ------------------------------- | ------------------------------------------- | ---------- | -------- |
| US-THEMING-BORDER-COLOR-DEFAULT | Plain Borders Use the Theme's Border Colour | 4          | Complete |
