# Dark Color Overrides

> **Feature Area**: Theming - authored dark-mode palette (`design.darkColors`)
> **Schema**: `src/domain/models/app/design/index.ts` (`darkColors`)
> **E2E Specs**: `specs/theming/dark-color-overrides.spec.ts`

---

## Overview

`design.colors` sets an app's palette. `design.darkColors` mirrors that structure and supplies the values used when the dark scheme is active, so one theme ships both palettes and no component needs a hand-written `dark:` variant.

A token left out of `darkColors` keeps its light value in both schemes. That is the right behaviour for a mode-invariant brand fill and the wrong one for anything with `background` or `text` in the name — which is precisely why an author needs the override to work: a text colour tuned for a white page is usually well under WCAG AA on a dark one.

Making this real is not a matter of emitting one more variable. `design.colors` feeds **two independent channels**:

| Channel     | Emitted by            | Consumed by                                        |
| ----------- | --------------------- | -------------------------------------------------- |
| `--color-X` | `@theme static` block | Tailwind utilities (`bg-X`, `text-X`)              |
| `--sv-Y`    | author `:root` block  | prestyled-by-default islands via `withVarFallback` |

A dark override that re-points only one of them leaves the two disagreeing at runtime: the `bg-background` utility keeps its light value while an island reading `--sv-bg` follows the platform's dark ramp. Both channels must move together.

The role channel is the harder half. The always-present v1 token layer ships its own dark cascade (`V1_ROOT_DARK`) that re-points every `--sv-*` role var under `html:is(.dark, [data-theme='dark'])`. An author override emitted at lower specificity — a bare `.dark {}`, or a plain `:root {}` — is silently masked by it, and the feature then looks implemented while changing nothing.

**Competitive context**: Tailwind v4, Radix Colors and GitHub Primer all express dark mode as a second set of values for the _same_ token names rather than a parallel set of classes, so component code stays scheme-agnostic. `darkColors` is Sovrium's configuration-as-code form of that contract.

---

## US-THEMING-DARK-COLOR-OVERRIDES: Authored Dark-Mode Palette

**As a** developer theming a Sovrium app,
**I want to** declare a second palette in `design.darkColors` that takes effect in dark mode,
**so that** my accent and text tokens stay legible and on-brand at night without me writing a `dark:` variant on every component.

### Configuration

```yaml
design:
  colors:
    signature: '#6b7f5e'
    signature-fg: '#4a5c3f' # tuned for a white page — 7.26:1
  darkColors:
    # `signature` is deliberately omitted: a mode-invariant brand fill.
    signature-fg: '#b9c9ab' # tuned for a dark page — 11.38:1
pages:
  - id: home
    name: home
    path: /
    components:
      - type: container
        props:
          className: bg-background
        children:
          - type: text
            element: p
            props:
              className: text-signature-fg
            content: Accent eyebrow — contrast-safe accent TEXT role
```

### Which scheme a first visit gets

A palette is only useful if something turns it on. The head script that puts `.dark` on `<html>` runs on every page.

**A declared dark palette follows the visitor's system scheme by default.** `darkColors` with no `colorScheme` behaves as `colorScheme: system`: a visitor whose system is dark gets the dark palette on the first paint, and one whose system is light keeps the light one. The explicit line still wins in both directions — `colorScheme: light` keeps a dark palette off for everyone, `colorScheme: dark` forces it on — and a visitor's own choice through a `theme-toggle` still wins over both.

An app with no `darkColors` follows the system too: an unset `colorScheme` is `system` for every app, so a dark-system visitor gets the engine's default dark palette, as in a shadcn/ui app (`APP-THEMING-THEME-TOGGLE-009`). An app designed for light only declares `design.colorScheme: light` (`APP-THEME-DARK-COLORS-007`).

The scheme is still applied by the no-FOUC head script, not by a `prefers-color-scheme` media query in the stylesheet: the dark palette is keyed on the `.dark` class, and the script is what honours a stored visitor choice before the first paint (DEC-172).

### Acceptance Criteria

| Spec ID                                 | Criterion                                                                                                                                                                                                                                                                                                                                         | Status |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-THEME-DARK-COLORS-001               | `darkColors` re-points the `--color-*` utility channel in dark mode, leaves light untouched, and is emitted under the html-prefixed dark selector                                                                                                                                                                                                 | ✅     |
| APP-THEME-DARK-COLORS-002               | A `darkColors` role key re-points the `--sv-*` role channel and beats the platform's `V1_ROOT_DARK` cascade                                                                                                                                                                                                                                       | ✅     |
| APP-THEME-DARK-COLORS-003               | A token omitted from `darkColors` keeps its light value in dark mode                                                                                                                                                                                                                                                                              | ✅     |
| APP-THEME-DARK-COLORS-004               | A dark-optimised accent text token meets WCAG AA (≥ 4.5:1) on the dark page (measured contrast ratio)                                                                                                                                                                                                                                             | ✅     |
| APP-THEME-DARK-COLORS-005               | A declared dark palette renders under a dark system preference when no `colorScheme` is set                                                                                                                                                                                                                                                       | ✅     |
| APP-THEME-DARK-COLORS-006               | A declared dark palette stays light under a light system preference when no `colorScheme` is set                                                                                                                                                                                                                                                  | ✅     |
| APP-THEME-DARK-COLORS-007               | An explicit light `colorScheme` keeps a declared dark palette off under a dark system preference                                                                                                                                                                                                                                                  | ✅     |
| APP-THEME-DARK-COLORS-008               | The sidebar's primary and ring follow the app's `primary` and `ring` (declared, or the defaults when the app declares no colour) in the light and the dark scheme, never keeping the registry's stock sidebar values                                                                                                                              | ✅     |
| APP-THEME-DARK-COLORS-009               | A `primary` and an `accent` declared in `colors` and left out of `darkColors` keep their light values in dark on every channel: the `bg-*` utility, the raw `--primary`/`--accent` variable, and each pair's `-foreground`, which keeps its light value too unless a dark foreground is declared. They never take shadcn/ui's default dark values | ✅     |
| APP-THEME-DARK-COLORS-010               | In the mounted operator console, a `primary` and an `accent` the app declares without dark values keep their light values and their light foregrounds when the console is dark                                                                                                                                                                    | ✅     |
| APP-THEME-DARK-COLORS-REGRESSION        | An authored dark palette reaches both token channels and clears AA                                                                                                                                                                                                                                                                                | ✅     |
| APP-THEME-DARK-COLORS-SCHEME-REGRESSION | A declared dark palette follows the visitor system scheme by default                                                                                                                                                                                                                                                                              | [ ]    |

### Implementation References

- **Emission**: `src/infrastructure/css/theme/theme-generators.ts` — `generateDarkColorOverrides` emits one `html:is(.dark, [data-theme='dark'])` block carrying `--color-*` for every authored dark key plus `--sv-*` for those with a v1 role slot.
- **Wiring**: `src/infrastructure/css/compiler.ts` — `generateThemeCSS` appends the block LAST, after `@theme static` and after the default theme layer, so it beats `V1_ROOT_DARK` on source order at equal specificity.
- **Selector**: the `html` prefix lifts specificity to (0,1,1). It is load-bearing twice over — above every `:root` (0,1,0), including the ones Tailwind emits afterwards, and able to win the tie against `V1_ROOT_DARK` by source order.
- **Deliberately not mirrored**: the light path's derived `#ffffff` foreground companions and its `#09090b` `foreground`-for-`background` default. Both derive a value for a LIGHT surface; the second would put near-black body text on a dark page.
- **Scheme default**: `src/presentation/render/page/theme-color-scheme.ts` — `needsColorSchemeScript` fires for a declared `darkColors`, and `buildColorSchemeScript` receives `system` when `colorScheme` is absent, so the `prefers-color-scheme` branch decides.
- **Scope**: `darkColors` overrides the palette, it does not extend it. A key present only in `darkColors` mints no utility, because `bg-X` / `text-X` exist only where `colors` registered `--color-X`.

---

## Coverage Summary

| User Story                      | Title                      | Spec Count | Status |
| ------------------------------- | -------------------------- | ---------- | ------ |
| US-THEMING-DARK-COLOR-OVERRIDES | Authored Dark-Mode Palette | 11         | ✅     |
| **Total**                       |                            | **5**      |        |
