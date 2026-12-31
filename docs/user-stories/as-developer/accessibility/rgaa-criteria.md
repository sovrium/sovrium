# RGAA Criteria

> **Feature Area**: Accessibility - engine-level RGAA 4.1 criteria an automated scan cannot judge
> **Schema**: none (rendering guarantee; no config option)
> **E2E Specs**: `specs/accessibility/rgaa-criteria.spec.ts`

---

## Overview

The RGAA sweep (`rgaa-sweep.md`) scans every engine page with axe. axe reads the markup at one instant, so it cannot press Tab, see what a focus ring looks like, notice that a link opens a new window, or tell a useful error message from a generic one. This story states those criteria as behaviours the engine guarantees, on every app, with no configuration.

The guarantees, grouped by RGAA theme:

- **New windows (13.2)**: every link the engine renders with `target="_blank"` says so in its accessible name, in the page language: English "(opens in a new tab)", French "(s’ouvre dans un nouvel onglet)". That covers the Sovrium badge, the dev-mode notice, the docs contribution links, a `link` component whose target is `_blank`, and the console's own links (which are config like any other app's).
- **Visible focus (10.7)**: a control styled `shadow-none` keeps its keyboard focus ring, and every chart part, the Sovrium badge and a form's native date field show it.
- **Modal dialogs (7.3, 12.8)**: while a modal dialog is open, Tab never leaves it, the page behind it is out of reach to assistive technology, and Escape closes it and returns focus to the control that opened it.
- **Required fields (11.10)**: every required control is exposed as required, the sign-in form's email and password included, and a visible legend in the page language explains the asterisk: English "Fields marked * are required", French "Les champs marqués * sont obligatoires".
- **Error messages and status messages (11.11, 7.5)**: a form submitted empty marks its fields in error and announces no generic "submission failed" message over them; a toast is announced through exactly one live region.
- **Structure (9.1, 9.3)**: an empty state's title is text, not a heading, as shadcn/ui draws it, so a page never jumps from its `h1` to an `h3`; a board's column titles are headings one level under the page's; and rows the engine draws as list items sit in a list.
- **Labels (11.1)**: a field's label names the control inside it — an input, a select's trigger, and a searchable combobox alike, even when the control sits inside a layout wrapper.
- **Language (8.7)**: a form writes its legend and its refusals in the language its page declares, even when the app declares no `languages` block.
- **New-tab buttons (13.2)**: a button whose click opens an address in a new tab announces it the way a new-tab link does.

Every string is an engine string: it lives in the engine catalogue, follows the page language, and an app renames it under the reserved `sovrium.` prefix like any other piece of engine chrome.

**Competitive context**: GOV.UK Frontend appends "(opens in new tab)" to every new-window link and explains required fields with a legend; the French DSFR does the same with "nouvelle fenêtre" and "Les champs marqués d’un astérisque sont obligatoires". Both use focus-trapping modal dialogs with `aria-modal`. Webflow and WordPress leave all of it to the site author. Sovrium renders this chrome itself, so it makes the GOV.UK/DSFR behaviour the default.

---

## US-ACCESSIBILITY-RGAA-CRITERIA: Engine Chrome Meets The RGAA Criteria A Scan Cannot Judge

**As a** developer publishing a Sovrium app that must meet RGAA 4.1,
**I want to** have the engine's links, buttons, focus rings, dialogs, forms, toasts, lists, boards and empty states behave accessibly for keyboard and screen-reader users, in the page language,
**so that** my app passes the criteria an automated scan cannot check without me patching engine chrome.

### Acceptance Criteria

| Spec ID                               | Criterion                                                                                                                                                 | Status |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-ACCESSIBILITY-CRITERIA-001        | The Sovrium badge and the dev-mode notice link announce that they open a new tab                                                                          | ✅     |
| APP-ACCESSIBILITY-CRITERIA-002        | A link the config opens in a new tab announces it in the page language                                                                                    | ✅     |
| APP-ACCESSIBILITY-CRITERIA-003        | The docs contribution links announce that they open a new tab                                                                                             | ✅     |
| APP-ACCESSIBILITY-CRITERIA-004        | The console link to the API reference announces that it opens a new tab                                                                                   | ✅     |
| APP-ACCESSIBILITY-CRITERIA-005        | A control styled shadow-none still draws its focus ring on keyboard focus                                                                                 | ✅     |
| APP-ACCESSIBILITY-CRITERIA-006        | Every chart part that takes keyboard focus shows a focus indicator                                                                                        | ✅     |
| APP-ACCESSIBILITY-CRITERIA-007        | A modal dialog keeps keyboard focus inside it and returns it on Escape                                                                                    | ✅     |
| APP-ACCESSIBILITY-CRITERIA-008        | A form with required fields exposes them and explains the asterisk in the page language                                                                   | ✅     |
| APP-ACCESSIBILITY-CRITERIA-009        | The sign-in form exposes its email and password as required                                                                                               | ✅     |
| APP-ACCESSIBILITY-CRITERIA-010        | An empty submit marks the fields in error and announces no generic failure                                                                                | ✅     |
| APP-ACCESSIBILITY-CRITERIA-011        | A failure toast is announced through exactly one live region                                                                                              | ✅     |
| APP-ACCESSIBILITY-CRITERIA-012        | An empty state title is not a heading, so the page headings keep their order                                                                              | ✅     |
| APP-ACCESSIBILITY-CRITERIA-013        | Rows the engine draws as list items sit in a list                                                                                                         | ✅     |
| APP-ACCESSIBILITY-CRITERIA-014        | A field's label names its control, a select's trigger and a control inside a layout wrapper included                                                      | ✅     |
| APP-ACCESSIBILITY-CRITERIA-015        | A board's column titles keep the page's heading order                                                                                                     | ✅     |
| APP-ACCESSIBILITY-CRITERIA-016        | A form writes its messages in the language its page declares                                                                                              | ✅     |
| APP-ACCESSIBILITY-CRITERIA-017        | A searchable combobox inside a field is named by the field label                                                                                          | ✅     |
| APP-ACCESSIBILITY-CRITERIA-018        | A button that opens an address in a new tab announces it in the page language                                                                             | ✅     |
| APP-ACCESSIBILITY-CRITERIA-019        | The Sovrium badge shows a focus indicator on keyboard focus                                                                                               | ✅     |
| APP-ACCESSIBILITY-CRITERIA-020        | A form's native date field shows a focus indicator on keyboard focus                                                                                      | ✅     |
| APP-ACCESSIBILITY-CRITERIA-021        | A section with no accessible name is not announced as an anonymous region; a named one stays a region                                                     | ✅     |
| APP-ACCESSIBILITY-CRITERIA-022        | The badge placed in the footer adds no second footer element after the page own footer                                                                    | ✅     |
| APP-ACCESSIBILITY-CRITERIA-023        | A translated new-tab link draws no visible space after its words once the page script has run, in any language, and its hidden notice keeps its own space | ✅     |
| APP-ACCESSIBILITY-CRITERIA-024        | A translated new-tab link keeps its width and its spaced name after a language switch and when a remembered language is repainted                         | ✅     |
| APP-ACCESSIBILITY-CRITERIA-025        | The skip link on a console page moves focus past the sidebar and the header to the page content                                                           | ✅     |
| APP-ACCESSIBILITY-CRITERIA-026        | On a console page there is one main landmark, it holds no navigation landmark, and the skip target precedes the page heading                              | ✅     |
| APP-ACCESSIBILITY-CRITERIA-REGRESSION | A keyboard and screen-reader user meets no audited engine defect                                                                                          | ✅     |

### RGAA criteria

| Criterion | RGAA       |
| --------- | ---------- |
| 001       | 13.2       |
| 002, 003  | 13.2       |
| 004       | 13.2       |
| 005       | 10.7       |
| 006       | 10.7       |
| 007       | 7.3, 12.8  |
| 008, 009  | 11.10      |
| 010, 011  | 11.11, 7.5 |
| 012       | 9.1        |
| 013       | 9.3        |
| 014, 017  | 11.1       |
| 015       | 9.1        |
| 016       | 8.7, 11.11 |
| 018       | 13.2       |
| 019, 020  | 10.7       |
| 021, 022  | 9.2, 12.6  |

The skip link is specified in `pages/accessibility.md` (APP-PAGES-ACCESSIBILITY-003 to -005), the marquee pause control's labels in `pages/interactivity/interactions.md` (APP-PAGES-INTERACTION-MARQUEE-006), the dark input token in `theming/theme-token-contrast.md` (APP-THEME-CONTRAST-013), and what axe can detect in `rgaa-sweep.md`.

A section is a region landmark only when it carries an accessible name (`aria-label` or `aria-labelledby`), which the native element already maps; the footer badge renders as a plain line after the main content (021, 022). Not covered: other badge placements, and sections the author names.

### Implementation References

- **Engine strings**: `src/domain/models/app/languages/interpreter-ui-strings.ts` — the new-window announcement and the required-fields legend, in English and French, overridable under the `sovrium.` prefix.
- **New-window links**: `src/presentation/render/page/sovrium-badge.tsx`, `src/presentation/render/page/dev-notice.tsx`, `src/presentation/render/markdown/docs-contribution-footer.tsx`, the `link` component renderer, and the other engine `target="_blank"` sites (file preview, attachments, URL cells, menu entries, chat attachments). A visually hidden suffix keeps the visible text unchanged.
- **Focus ring under `shadow-none`**: the utilities-layer `shadow-none` rule must not remove a `focus-visible` ring.
- **Charts**: `src/presentation/islands/chart/` — the focusable chart surface draws the token focus ring.
- **Modal dialogs**: the `dialog` island (`aria-modal="true"`, the focus trap, Escape and focus return).
- **Forms**: the hosted-form and auth-form renderers (`required` / `aria-required`, the legend), and the form runtime's handling of a validation refusal and of its toasts.
- **Empty state**: `src/presentation/render/registry/display-components.tsx` — the `empty` title as a `div`, as shadcn/ui's `EmptyTitle` is.

---

## Coverage Summary

| User Story                     | Title                                                     | Spec Count | Status |
| ------------------------------ | --------------------------------------------------------- | ---------- | ------ |
| US-ACCESSIBILITY-RGAA-CRITERIA | Engine Chrome Meets The RGAA Criteria A Scan Cannot Judge | 26         | ✅     |
| **Total**                      |                                                           | **26**     |        |
