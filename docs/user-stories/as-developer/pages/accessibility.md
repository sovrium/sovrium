# Page Accessibility

> **Feature Area**: Pages - Accessibility (page-chrome-wide)
> **Schema**: `src/presentation/render/page` (page chrome)
> **E2E Specs**: `specs/pages/accessibility.spec.ts`

---

## Overview

Sovrium renders an accessible page chrome around every page's content. A **skip link** is the first focusable element on every page so keyboard and screen-reader users can bypass the navigation and jump straight to the main content. Activating the skip link moves focus into the `<main>` region.

The skip link is engine chrome, so it speaks the page's language and wears the app's colours: its text comes from the engine string catalogue (English "Skip to main content", French "Aller au contenu principal"), an app renames it under the reserved `sovrium.page.skipToContent` translation key, and once focused it is painted with the app's role tokens rather than a fixed palette colour the app cannot reach (RGAA 8.7 and 3.2).

**Competitive context**: WCAG 2.1 (2.4.1 Bypass Blocks) requires a skip mechanism; WordPress themes and most docs frameworks (Docusaurus, Nextra) ship a skip link by default. Sovrium provides it page-chrome-wide so every app inherits it without configuration.

---

## US-PAGES-ACCESSIBILITY: Skip Link Navigation

**As a** keyboard or screen-reader user,
**I want to** find a skip link as the first focusable element that moves focus to the main content,
**so that** I can bypass repetitive navigation on every page without configuration.

### Acceptance Criteria

| Spec ID                            | Criterion                                                                                                                                                             | Status |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-ACCESSIBILITY-001        | A skip link is the first focusable element in the page chrome                                                                                                         | ✅     |
| APP-PAGES-ACCESSIBILITY-002        | Activating the skip link moves focus to the main content region                                                                                                       | ✅     |
| APP-PAGES-ACCESSIBILITY-003        | The skip link is written in the page language                                                                                                                         | ✅     |
| APP-PAGES-ACCESSIBILITY-004        | An app renames the skip link with the sovrium.page.skipToContent key                                                                                                  | ✅     |
| APP-PAGES-ACCESSIBILITY-005        | The focused skip link is painted with the app role tokens                                                                                                             | ✅     |
| APP-PAGES-ACCESSIBILITY-006        | On a page that opens with its own header and navigation, the skip link moves the focus past them to the content, and the page keeps one main landmark holding neither | ✅     |
| APP-PAGES-ACCESSIBILITY-007        | A page that closes with its own footer draws it after the main landmark, as the page's contentinfo, on a content-directory page as on a plain one                     | ✅     |
| APP-PAGES-ACCESSIBILITY-REGRESSION | User can skip to main content via the first-focusable skip link                                                                                                       | ✅     |

**A page that opens with its own header** (APP-PAGES-ACCESSIBILITY-006): the skip link's target is the page's `main` landmark, and that landmark starts after a leading `element: header` component, so activating the link and pressing Tab lands in the content rather than on the first navigation link. A page has no key naming its own skip target.

**A page that closes with its own footer** (APP-PAGES-ACCESSIBILITY-007): the trailing run of `element: footer` components is drawn after `main`, because a `footer` inside `main` is not a `contentinfo` landmark: a screen reader would hear the site footer as part of the article. It is drawn mirroring the leading header drawn before it, on a content-directory page and on a plain page whose `main` the engine draws. A footer followed by anything but an overlay stays where it is, and a page whose author supplies its own `element: main` container keeps its structure.

### Implementation References

- **Page chrome**: `src/presentation/render/page` (the skip link is the first focusable element and targets the `<main>` region by id)
- **Skip-link text**: a `page.skipToContent` entry in `src/domain/models/app/languages/interpreter-ui-strings.ts` (en "Skip to main content", fr "Aller au contenu principal"), resolved for the page's language like every engine string
- **Skip-link colours**: role-token classes (the primary pair, or foreground on background)

---

## Coverage Summary

| User Story             | Title                | Spec Count | Status |
| ---------------------- | -------------------- | ---------- | ------ |
| US-PAGES-ACCESSIBILITY | Skip Link Navigation | 7          | ✅     |
| **Total**              |                      | **7**      |        |
