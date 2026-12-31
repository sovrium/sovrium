# Theme Toggle

> **Feature Area**: Theming - Runtime light/dark theme toggle
> **Schema**: `src/domain/models/app/design/index.ts` (`design.colorScheme`), `theme-toggle` component
> **E2E Specs**: `specs/theming/theme-toggle.spec.ts`

---

## Overview

Sovrium ships a `theme-toggle` component that flips the page between light and dark at runtime by toggling a `.dark` class on the `<html>` element. The choice persists in `localStorage` across navigation, defaults to the visitor's `prefers-color-scheme`, and applies before first paint via an inline head script (no flash of unstyled/incorrect theme). A `design.colorScheme` setting forces a default scheme.

**Competitive context**: Tailwind's class-based dark mode, Docusaurus, and most docs frameworks ship a persisted, no-FOUC theme toggle that respects system preference. Sovrium provides it as a first-class component + `design.colorScheme` setting.

---

## US-THEMING-THEME-TOGGLE: Runtime Theme Toggle

**As a** visitor,
**I want to** toggle between light and dark themes with a button that persists my choice, respects my system preference, and never flashes the wrong theme,
**so that** I can read in my preferred theme consistently across the whole site.

### Configuration

```yaml
design:
  colorScheme: dark
pages:
  - id: home
    name: home
    path: /
    components:
      - type: theme-toggle
      - type: text
        element: h1
        content: Welcome
```

### Acceptance Criteria

| Spec ID                             | Criterion                                                                                                                                          | Status |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-THEMING-THEME-TOGGLE-001        | The `theme-toggle` component renders a button                                                                                                      | ✅     |
| APP-THEMING-THEME-TOGGLE-002        | Clicking the toggle flips the `.dark` class on `<html>` and the visible colors                                                                     | ✅     |
| APP-THEMING-THEME-TOGGLE-003        | The chosen theme persists in `localStorage` across navigation                                                                                      | ✅     |
| APP-THEMING-THEME-TOGGLE-004        | `<html>` class is set by an inline head script before content (no FOUC)                                                                            | ✅     |
| APP-THEMING-THEME-TOGGLE-005        | The default theme follows the visitor's `prefers-color-scheme`                                                                                     | ✅     |
| APP-THEMING-THEME-TOGGLE-006        | `design.colorScheme: 'dark'` forces a dark default scheme                                                                                          | ✅     |
| APP-THEMING-THEME-TOGGLE-007        | A `theme-toggle` hosted in a referenced component template emits the no-FOUC head script                                                           | ✅     |
| APP-THEMING-THEME-TOGGLE-008        | Every page emits the color-scheme boot script, one with no `theme-toggle` and no `colorScheme` included                                            | ✅     |
| APP-THEMING-THEME-TOGGLE-009        | With no dark palette and no `colorScheme` an app follows a dark system; `colorScheme: light` keeps it light                                        | ✅     |
| APP-THEMING-THEME-TOGGLE-010        | The toggle says whether the dark theme is on through `aria-pressed`, kept true on the next page and false again once pressed, under one fixed name | ✅     |
| APP-THEMING-THEME-TOGGLE-011        | Both toggle variants offer a target of at least 24 by 24 pixels when the author sets no class                                                      | ✅     |
| APP-THEMING-THEME-TOGGLE-REGRESSION | User can toggle, persist, and default the theme without a flash                                                                                    | ✅     |

### Notes

**Template-hosted toggles** (APP-THEMING-THEME-TOGGLE-007/008): a real site puts its `theme-toggle` inside a shared site-header `app.components` template referenced from every page. The no-FOUC detection (`needsColorSchemeScript` in `src/presentation/render/page/theme-color-scheme.ts`) descends into component references so a persisted dark choice re-applies on every page load — and since an unset `design.colorScheme` means `system`, every page emits it, toggle or no toggle (008).

**An unset `colorScheme` is `system`, for every app** (APP-THEMING-THEME-TOGGLE-009, with `APP-THEME-DARK-COLORS-005..007` in `dark-color-overrides.md`): the boot script is emitted on every page and the page follows the visitor's system scheme. An app that declares `design.darkColors` follows it onto its own dark palette; one that declares none follows it onto the engine's default dark palette, as a shadcn/ui app does. An app designed for light only declares `design.colorScheme: light`, and stays light whatever the visitor's system says; a visitor's own choice through a `theme-toggle` still wins. The rationale, and why the path stays script-driven rather than a `prefers-color-scheme` media query, is DEC-172.

**State and target size** (APP-THEMING-THEME-TOGGLE-010/011): the toggle is a toggle button in the WAI-ARIA sense. Its accessible name stays fixed ("Toggle theme", or the author's `label`) and `aria-pressed` carries the state: `true` while the page is dark, `false` while it is light. The runtime sets it when the page loads (from the scheme the boot script applied) and after every press, so a screen-reader user hears which theme is on (WCAG 4.1.2). With no author class, both variants draw a target of at least 24 by 24 pixels (WCAG 2.5.8). `aria-pressed` under a fixed name is the shape the APG prescribes for a toggle button.

### Implementation References

- **Component**: a `theme-toggle` component type that renders a button toggling the `.dark` class on `<html>`
- **Schema**: `src/domain/models/app/design/index.ts` (`design.colorScheme`: `light | dark | system` default)
- **No-FOUC script**: an inline head script reads `localStorage`/`prefers-color-scheme` and sets the `<html>` class before content renders
- **Detection**: `src/presentation/render/page/theme-color-scheme.ts` (`needsColorSchemeScript` — walks referenced `app.components` templates; the script is emitted on every page, since an unset `colorScheme` follows the system)

---

## Coverage Summary

| User Story              | Title                | Spec Count | Status |
| ----------------------- | -------------------- | ---------- | ------ |
| US-THEMING-THEME-TOGGLE | Runtime Theme Toggle | 12         | ✅     |
| **Total**               |                      | **11**     |        |
