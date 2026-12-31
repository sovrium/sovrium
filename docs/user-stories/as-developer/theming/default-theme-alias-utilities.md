# Theming — Default Theme Honors shadcn-Convention Alias Utilities

> **Feature Area**: Theming - Default theme token vocabulary (shadcn-convention alias utilities)
> **Schema**: `src/infrastructure/css/theme/default-theme-layer.ts` (safelist + `@theme` registrations) — parity with `src/infrastructure/css/theme/theme-generators.ts` (`COLOR_TO_SV_TOKEN`)
> **E2E Specs**: `specs/theming/default-theme-alias-utilities.spec.ts`

---

## Overview

Sovrium's custom-theme generator accepts shadcn-convention author color keys and maps them to the v1 role tokens — `COLOR_TO_SV_TOKEN` in `theme-generators.ts` handles `primary-foreground → primary-fg`, `card → bg-raised`, `muted → bg-subtle`, `muted-foreground → fg-muted`, `popover → bg-overlay`, `destructive → error-solid`, `destructive-foreground → error-solid-fg`. So an app with a `design` block can freely write `text-primary-foreground`, `bg-card`, `text-muted-foreground`, etc.

The **default theme layer** (used by any app with NO `design` colour keys) mints the same names, so a shadcn-convention utility never silently paints nothing. shadcn names are the ubiquitous vocabulary: templates and third-party configs reach for them, and an unminted `text-primary-foreground` would leave a label in its inherited colour, near-white on a near-white button in dark mode.

### Intended behavior

The default theme layer **mints the same shadcn-convention alias utilities** the custom-theme generator accepts — it registers `--color-primary-foreground`, `--color-card`, `--color-muted`, `--color-muted-foreground`, `--color-popover`, `--color-destructive`, `--color-destructive-foreground` (and their `bg-`/`text-` families) as `@theme` colors aliased to their `--sv-*` role tokens, and safelists them — so they resolve to the correct role token in **both** light and dark. Configs authored with shadcn names render legibly (WCAG AA) on the default theme.

See **DEC-060** for the decision (mint the aliases vs. rewrite every template to v1 names).

**Competitive context**: shadcn/ui, Radix Themes, and Tailwind UI all treat `*-foreground` / `card` / `muted` as first-class token names with AA-verified pairings. Honoring the same vocabulary everywhere keeps the two paths alike.

---

## US-THEMING-DEFAULT-THEME-ALIAS-UTILITIES: Default theme renders shadcn-convention utilities legibly in both modes

**As a** developer using Sovrium's default theme (no `design.colors`),
**I want to** style with the shadcn-convention utilities (`text-primary-foreground`, `bg-card`, `text-muted-foreground`, …) that the custom-theme path accepts,
**so that** buttons and surfaces I author with those names render legibly (WCAG AA) in both light and dark.

### Configuration

```yaml
# No `design.colors` — the app inherits the platform default theme.
pages:
  - id: '1'
    name: home
    path: /
    components:
      - type: container
        props:
          className: bg-background p-8
        children:
          # A primary button authored with shadcn names — must be legible, not invisible.
          - type: button
            props:
              className: bg-primary text-primary-foreground px-4 py-2 rounded-md
            content: + New post
          # A card surface with a foreground label.
          - type: container
            props:
              className: bg-card text-foreground p-4 rounded-md
            children:
              - type: text
                element: span
                content: Sign out
```

### Acceptance Criteria

| Spec ID                    | Criterion                                                                                                                                                                                                                     | Status |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-THEME-ALIAS-001        | On the default theme, `bg-primary` + `text-primary-foreground` meets WCAG AA (≥ 4.5:1) in LIGHT mode (measured contrast)                                                                                                      | ✅     |
| APP-THEME-ALIAS-002        | On the default theme, `bg-primary` + `text-primary-foreground` meets WCAG AA (≥ 4.5:1) in DARK mode                                                                                                                           | ✅     |
| APP-THEME-ALIAS-003        | On the default theme, `text-primary-foreground` mints a computed color (non-empty) equal to `text-primary-fg` (the alias resolves, not no-op)                                                                                 | ✅     |
| APP-THEME-ALIAS-004        | On the default theme, `bg-card` mints the non-transparent `--card` surface, set apart from `bg-background` wherever the default palette sets the two apart (in dark), and `bg-card` + `text-foreground` meets AA in dark mode | ✅     |
| APP-THEME-ALIAS-005        | On the default theme, in light and dark, `text-success` and `text-warning` paint their `-fg` ink (not `-solid`), `text-error` paints the destructive role, and `text-info` and `bg-info` resolve to the `-fg` info ink        | ✅     |
| APP-THEME-ALIAS-REGRESSION | On the default theme, the shadcn-convention primary-button + card surfaces resolve their alias utilities and clear WCAG AA in both light and dark                                                                             | ✅     |

### Implementation References

- **Default theme layer**: `src/infrastructure/css/theme/default-theme-layer.ts` — registers the shadcn-convention `--color-*` alias keys as `@theme` colors pointing at their `--sv-*` role tokens (`--color-primary-foreground → --sv-primary-fg`, `--color-card → --sv-bg-raised`, `--color-muted → --sv-bg-subtle`, `--color-muted-foreground → --sv-fg-muted`, `--color-popover → --sv-bg-overlay`, `--color-destructive → --sv-error-solid`, `--color-destructive-foreground → --sv-error-solid-fg`) and adds each `bg-`/`text-` utility to the safelist so it is always emitted. It mirrors the `COLOR_TO_SV_TOKEN` vocabulary in `theme-generators.ts` so the default and custom-theme paths accept the same names.
- **Measurement**: E2E measures the real browser-computed contrast (canvas-resolved sRGB → WCAG relative-luminance ratio) in both modes — the same harness as `theme-token-contrast.spec.ts`. See DEC-060.

---

## Coverage Summary

| User Story                               | Title                                                                   | Spec Count | Status |
| ---------------------------------------- | ----------------------------------------------------------------------- | ---------- | ------ |
| US-THEMING-DEFAULT-THEME-ALIAS-UTILITIES | Default theme renders shadcn-convention utilities legibly in both modes | 4          | ⏳     |
| **Total**                                |                                                                         | **4**      |        |
