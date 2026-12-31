# Theme Token Contrast

> **Feature Area**: Theming - Default theme token accessibility (WCAG AA contrast)
> **Schema**: `src/infrastructure/css/theme/default-theme-layer.ts` (`--sv-fg-subtle`)
> **E2E Specs**: `specs/theming/theme-token-contrast.spec.ts`

---

## Overview

Every app built on Sovrium inherits the platform's default theme tokens unless it overrides them. Tokens whose name marks them as **text** colors (`text-foreground`, `text-foreground-muted`, `text-foreground-subtle`, …) must therefore meet the WCAG 2.x **AA** contrast threshold against the page background out of the box — otherwise every un-themed app ships inaccessible body/helper text.

`text-foreground-subtle` (backed by `--sv-fg-subtle`) is used for de-emphasised but still-readable small text (timestamps, helper hints, metadata). It is a TEXT token, so it must clear **4.5:1** (AA, small text) on `bg-background` in BOTH light and dark mode.

The default value clears 4.5:1 while remaining clearly "subtle" (visibly lighter than `text-foreground-muted`).

The same guarantee covers the colour pairs an automated page scan cannot isolate reliably, because they depend on which surface a token lands on: `text-muted-foreground` on the `bg-background`, `bg-muted` and `bg-card` surfaces must clear **4.5:1**; the placeholder of a rendered text input must clear **4.5:1** against the input; and the input's border must reach **3:1** against the page background (WCAG 1.4.11 non-text contrast, RGAA criterion 3.3), since an unfilled input is identified by its border alone. The destructive colour is held to the same 4.5:1 where it carries text: a `text-destructive` label on its translucent destructive tint (10% in light, 20% in dark — the resting fill of the destructive button, badge, menu item and error notice), over the page and over a muted panel, and the label of a solid destructive fill. Each pair holds in light and in dark mode, measured on the composited colour a sighted user sees (translucent tokens are blended over what lies beneath them). In dark mode the input must actually wear the dark `--input` token: a border that falls back to the light value, or a fill that resolves to transparent, is a defect even where a ratio happens to pass.

**Competitive context**: Tailwind's default palette, Radix Colors, and GitHub Primer all publish AA-verified text token pairs and treat sub-AA text tokens as bugs. Sovrium guarantees its default text tokens pass AA so every app inherits accessible defaults with zero configuration.

---

## US-THEMING-THEME-TOKEN-CONTRAST: Default Subtle-Foreground Meets WCAG AA

**As a** developer using Sovrium's default theme,
**I want to** have the `text-foreground-subtle` token meet WCAG AA contrast against the background in both light and dark mode,
**so that** my app's de-emphasised small text is legible and accessible without me hand-tuning the palette.

### Configuration

```yaml
# No `design` block — the app inherits the platform default design system.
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
              className: text-foreground-subtle
            content: Subtle helper text — last synced 3 days ago
```

### Acceptance Criteria

| Spec ID                       | Criterion                                                                                                                                                                                                                                                                              | Status |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-THEME-CONTRAST-001        | `text-foreground-subtle` on `bg-background` meets WCAG AA (≥ 4.5:1) in light mode (measured contrast ratio)                                                                                                                                                                            | ✅     |
| APP-THEME-CONTRAST-002        | `text-foreground-subtle` on `bg-background` meets WCAG AA (≥ 4.5:1) in dark mode (measured contrast ratio)                                                                                                                                                                             | ✅     |
| APP-THEME-CONTRAST-003        | `text-muted-foreground` on `bg-background` meets WCAG AA (≥ 4.5:1) in light mode                                                                                                                                                                                                       | ✅     |
| APP-THEME-CONTRAST-004        | `text-muted-foreground` on `bg-background` meets WCAG AA (≥ 4.5:1) in dark mode                                                                                                                                                                                                        | ✅     |
| APP-THEME-CONTRAST-005        | `text-muted-foreground` on `bg-muted` meets WCAG AA (≥ 4.5:1) in light mode                                                                                                                                                                                                            | ✅     |
| APP-THEME-CONTRAST-006        | `text-muted-foreground` on `bg-muted` meets WCAG AA (≥ 4.5:1) in dark mode                                                                                                                                                                                                             | ✅     |
| APP-THEME-CONTRAST-007        | `text-muted-foreground` on `bg-card` meets WCAG AA (≥ 4.5:1) in light mode                                                                                                                                                                                                             | ✅     |
| APP-THEME-CONTRAST-008        | `text-muted-foreground` on `bg-card` meets WCAG AA (≥ 4.5:1) in dark mode                                                                                                                                                                                                              | ✅     |
| APP-THEME-CONTRAST-009        | A text input's placeholder meets WCAG AA (≥ 4.5:1) against the input in light mode                                                                                                                                                                                                     | ✅     |
| APP-THEME-CONTRAST-010        | A text input's placeholder meets WCAG AA (≥ 4.5:1) against the input in dark mode                                                                                                                                                                                                      | ✅     |
| APP-THEME-CONTRAST-011        | A text input's border reaches 3:1 against the page background in light mode                                                                                                                                                                                                            | ✅     |
| APP-THEME-CONTRAST-012        | A text input's border reaches 3:1 against the page background in dark mode                                                                                                                                                                                                             | ✅     |
| APP-THEME-CONTRAST-013        | In dark mode a text input's border is the dark `--input` value and its fill is not transparent                                                                                                                                                                                         | ✅     |
| APP-THEME-CONTRAST-014        | A `text-destructive` label meets WCAG AA (≥ 4.5:1) on its 10% destructive tint over `bg-background` in light mode                                                                                                                                                                      | ✅     |
| APP-THEME-CONTRAST-015        | A `text-destructive` label meets WCAG AA (≥ 4.5:1) on its 10% destructive tint over `bg-muted` in light mode                                                                                                                                                                           | ✅     |
| APP-THEME-CONTRAST-016        | The label of a solid `bg-destructive` fill meets WCAG AA (≥ 4.5:1) in light mode                                                                                                                                                                                                       | ✅     |
| APP-THEME-CONTRAST-017        | A `text-destructive` label meets WCAG AA (≥ 4.5:1) on its 20% destructive tint over `bg-background` in dark mode                                                                                                                                                                       | ✅     |
| APP-THEME-CONTRAST-018        | An `accent` declared without its `accent-foreground` (a cream, `#f3ead8`) gets one derived ink on both `--accent-foreground` and `--color-accent-foreground`, and it reads at ≥ 4.5:1 on the accent: white when white reaches 3:1 against the base, else the near-black `#09090b`      | ✅     |
| APP-THEME-CONTRAST-019        | A `primary` declared alone in a mid blue (`#3b82f6`) keeps a white foreground on both `--primary-foreground` and `--color-primary-foreground`                                                                                                                                          | ✅     |
| APP-THEME-CONTRAST-020        | A form's text input draws its resting border with the declared `input` colour, never the `border` hairline, so it reaches 3:1 against the page background wherever the app's `input` does                                                                                              | ✅     |
| APP-THEME-CONTRAST-021        | Every highlighted token on an added line of a `diff` code block meets WCAG AA (≥ 4.5:1) on that line's tint, composited over the block, in light mode                                                                                                                                  | ✅     |
| APP-THEME-CONTRAST-022        | Every highlighted token on an added line of a `diff` code block meets WCAG AA (≥ 4.5:1) on that line's tint, composited over the block, in dark mode                                                                                                                                   | ✅     |
| APP-THEME-CONTRAST-023        | An app that declares its own `background` and `muted-foreground` (a warm stone `#e6e1da`, a warm brown-black `#2a2523` in dark) keeps `text-foreground-subtle` at ≥ 4.5:1 on it in both modes, no louder than its muted ink; an app declaring no palette keeps the engine's subtle ink | ✅     |
| APP-THEME-CONTRAST-024        | The focus ring token reaches 3:1 against the page background in light mode                                                                                                                                                                                                             | ✅     |
| APP-THEME-CONTRAST-025        | The focus ring token reaches 3:1 against the page background in dark mode                                                                                                                                                                                                              | ✅     |
| APP-THEME-CONTRAST-026        | The sidebar ring token reaches 3:1 against the page background in light and dark mode                                                                                                                                                                                                  | ✅     |
| APP-THEME-CONTRAST-027        | An input focused from the keyboard draws a border that reaches 3:1 in light and dark mode                                                                                                                                                                                              | ✅     |
| APP-THEME-CONTRAST-028        | Every status badge tone (success, warning, destructive, info) reaches 4.5:1 on its fill in light mode                                                                                                                                                                                  | ✅     |
| APP-THEME-CONTRAST-029        | Every status badge tone reaches 4.5:1 on its fill in dark mode                                                                                                                                                                                                                         | ✅     |
| APP-THEME-CONTRAST-030        | `text-foreground-subtle` on `bg-card` meets WCAG AA in dark mode                                                                                                                                                                                                                       | ✅     |
| APP-THEME-CONTRAST-031        | An app declaring its own ring colour keeps it, however low its contrast                                                                                                                                                                                                                | ✅     |
| APP-THEME-CONTRAST-032        | A native select resting on its empty choice (« All statuses ») reads at 4.5:1 or more on its own fill over the page in light mode, since its words name the choice in force                                                                                                            | ✅     |
| APP-THEME-CONTRAST-033        | The same native select reads at 4.5:1 or more in dark mode, measured once the scheme's colour transitions have finished                                                                                                                                                                | ✅     |
| APP-THEME-CONTRAST-034        | `sovrium validate` exits 0 and warns when the declared `design.colors.muted-foreground` reads under 4.5:1 on the background, naming the key, both colours, the ratio rounded down and 4.5:1, and which way to move the colour                                                          | ✅     |
| APP-THEME-CONTRAST-035        | The same warning names `design.darkColors.muted-foreground` when only the dark muted text reads under 4.5:1 on the dark background                                                                                                                                                     | ✅     |
| APP-THEME-CONTRAST-036        | No muted-text warning for a muted colour reading at 4.5:1 or more, nor for a scheme that declares neither its background nor its muted colour                                                                                                                                          | ✅     |
| APP-THEME-CONTRAST-037        | A declared background that leaves the default muted text under 4.5:1 is warned about, naming the background and the muted colour to declare                                                                                                                                            | ✅     |
| APP-THEME-CONTRAST-REGRESSION | Default subtle-foreground token meets WCAG AA in both light and dark mode                                                                                                                                                                                                              | ✅     |

### Implementation References

- **Token**: `src/infrastructure/css/theme/default-theme-layer.ts` — both values clear 4.5:1 on `bg-background` and stay clearly lighter than `--sv-fg-muted`.
- **Muted text, placeholder and input border**: the shadcn `--muted-foreground`, `--muted`, `--card` and `--input` values in the default layer (`default-theme-layer.generated.ts`, generated from the pinned registry snapshot), and the input recipe in `src/presentation/design/input-default-classes.ts`.
- **Diff lines**: the added-line tint of a `diff` code block is the line recipe in `src/presentation/design/code-block-line-classes.ts`; the token inks it sits under are floored against the block ground in `src/infrastructure/css/theme/code-block-theme-palette.ts`. The light tint must leave every token at 4.5:1 (021), and so must the dark one (022).
- **Measurement**: E2E measures the real browser-computed contrast (canvas-resolved sRGB → WCAG relative-luminance ratio) in both modes; no schema change is required.
- **A declared ground (`-023`)**: the subtle ink is a fixed neutral, so it clears 4.5:1 on the default ground but not on every ground an app declares. It is derived, per scheme, from the `background` and `muted-foreground` that scheme declares (either one is enough; the other is the platform default for the scheme), so it reaches 4.5:1 on the declared ground and stays no louder than the declared muted ink. **The under-AA edge: readability wins.** When the declared muted ink itself reads under 4.5:1 on the declared ground, both rules cannot hold; the subtle ink is then moved toward black or white just far enough to reach 4.5:1, which makes it louder than the muted ink, and the manual tells the author to raise the muted ink instead. The `-023` scenario declares muted inks that reach AA, so its "no louder" assertion holds; the edge is pinned by the derivation's unit test (`subtle-ink-service.test.ts`). A declared `foreground-subtle` is used as written, and a scheme that declares neither colour keeps the engine's subtle ink. The derived ink is a stylesheet companion only: the token document does not list `foreground-subtle` unless the app declares it (it is a retired name).
- **Muted text an app declares (`-034` … `-037`, DEC-1423)**: the subtle ink is derived for a declared ground (`-023`), but the muted ink is the author's word and is never moved. So `sovrium validate` (and only `validate`, which never changes its exit code for it) prints one `Warning:` line per scheme whose muted ink reads under 4.5:1 on that scheme's page background. A scheme is measured only when it declares `background` or `muted-foreground` (under any key that repaints them, `foreground-muted` included), the colour it leaves out being the platform's own for that scheme. The ratio is rounded down to two decimals; an unreadable or translucent colour is not measured. Pointers: `contrastRatio` in `src/domain/kernel/color/color-contrast.ts`, `subtle-ink-service.ts` for how a palette's key is read, and the `warnings` list of `validateParsedConfig` in `src/cli/commands/validate.ts`.

---

## Coverage Summary

| User Story                      | Title                                   | Spec Count | Status |
| ------------------------------- | --------------------------------------- | ---------- | ------ |
| US-THEMING-THEME-TOKEN-CONTRAST | Default Subtle-Foreground Meets WCAG AA | 18         | ✅     |
| **Total**                       |                                         | **18**     |        |
