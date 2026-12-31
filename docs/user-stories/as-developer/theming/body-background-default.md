# Body Background Default

> **Feature Area**: Theming - the colour a page is painted in behind its components
> **Schema**: `src/domain/models/app/design/index.ts` (`colors.background`, `darkColors.background`)
> **E2E Specs**: `specs/theming/body-background-default.spec.ts`
> **Decision**: DEC-244 point 5

---

## Overview

A page whose components do not cover the whole window shows whatever is behind them. Left to the browser, that is white, in the dark scheme too, where a light page edge frames dark content.

The theme carries the page colour as a token (`--color-background`, the `bg-background` utility), re-pointed by `design.colors.background` and, in the dark scheme, by `design.darkColors.background`. The base layer paints `body` in it, so a page is the theme's colour edge to edge and needs no backdrop of its own.

**Competitive context**: shadcn/ui's base layer carries the same rule (`body { @apply bg-background text-foreground }`), and so do Radix Themes (`.radix-themes` sets the page background) and every Tailwind starter that ships a dark mode. A page that paints its own background is the exception, not the default.

---

## US-THEMING-BODY-BACKGROUND-DEFAULT: The Page Is Painted in the Theme Background

**As a** developer styling a Sovrium app,
**I want to** have every page painted in the theme's background colour, in the light and the dark scheme,
**so that** a short page does not show the browser's white around it, and no page needs a full-window backdrop of its own.

### Configuration

```yaml
design:
  colors:
    background: '#f5efe3'
  darkColors:
    background: '#1b2432'
pages:
  - name: welcome
    path: /
    meta:
      lang: en-US
      title: Welcome
      description: The Halden staff site
    components:
      - type: text
        element: h1
        content: Welcome to the Halden staff site
```

### Acceptance Criteria

| Spec ID                      | Criterion                                                                                                    | Status |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------ | ------ |
| APP-THEME-BODY-BG-001        | A page with no background of its own is painted in the theme's background colour, not left transparent       | ✅     |
| APP-THEME-BODY-BG-002        | An authored `colors.background` paints the page, and `darkColors.background` paints it in the dark scheme    | ✅     |
| APP-THEME-BODY-BG-003        | A component that paints its own background, such as `bg-background-raised`, still wins over the page default | ✅     |
| APP-THEME-BODY-BG-REGRESSION | The page follows the theme background in both schemes and yields to a painted component                      | ✅     |

### Implementation References

- **Base layer**: `src/infrastructure/css/theme/theme-layer-generators.ts` — `buildBodyClasses` returns the font, `antialiased`, `text-foreground` and `bg-background`, inside `@layer base`, so any utility still beats it.
- **Token**: `--color-background` is always registered (zero-config included), re-pointed by `design.colors.background` and, in dark mode, by `design.darkColors.background` or the platform's dark cascade — the same channel `APP-THEME-BORDER-003` reads for the border.

---

## Coverage Summary

| User Story                         | Title                                       | Spec Count | Status   |
| ---------------------------------- | ------------------------------------------- | ---------- | -------- |
| US-THEMING-BODY-BACKGROUND-DEFAULT | The Page Is Painted in the Theme Background | 4          | Complete |
