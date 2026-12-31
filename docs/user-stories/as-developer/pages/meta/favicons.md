# Favicons & App Icons

> **Feature Area**: Pages - SEO & Metadata - Favicons
> **Schema**: `src/domain/models/app/pages/meta/index.ts`
> **E2E Specs**: `specs/pages/meta/favicons.spec.ts`

---

## Overview

Favicon and app icon configuration for browser tabs, bookmarks, mobile home screens, and PWAs. Supports two complementary styles:

1. **Simple favicon** — a single string path (`favicon: './favicon.ico'`) for quick branding.
2. **Multi-device favicon set** — a `favicons` array of objects with `rel`, `href`, optional `sizes`, `type`, and `color` for comprehensive coverage across browsers, iOS, Safari pinned tabs, and PWA manifests.

---

## US-PAGES-META-FAVICONS: Favicons & Multi-Device App Icons

**As a** developer,
**I want to** configure both a simple favicon and a complete multi-device favicon set for my application,
**so that** my brand is displayed correctly across browser tabs, iOS home screens, Safari pinned tabs, and PWAs.

### Configuration

```yaml
pages:
  - id: home
    name: home
    path: /
    meta:
      # Simple single-file favicon (covers basic browser tab use case)
      favicon: ./public/favicon.ico
      # Comprehensive multi-device set (additive — combined with `favicon` in the same head)
      favicons:
        - rel: icon
          type: image/png
          sizes: '16x16'
          href: ./favicon-16x16.png
        - rel: icon
          type: image/png
          sizes: '32x32'
          href: ./favicon-32x32.png
        - rel: icon
          type: image/svg+xml
          href: ./icon.svg
        - rel: apple-touch-icon
          sizes: '180x180'
          href: ./apple-touch-icon.png
        - rel: mask-icon
          href: ./safari-pinned-tab.svg
          color: '#FF5733'
        - rel: manifest
          href: ./site.webmanifest
    components: []
```

### Acceptance Criteria

| Spec ID                              | Criterion                                                                                                                                                                | Status |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-PAGES-FAVICON-001                | Reference default favicon file from a single string path                                                                                                                 | ✅     |
| APP-PAGES-FAVICON-002                | Support legacy `.ico` format                                                                                                                                             | ✅     |
| APP-PAGES-FAVICON-003                | Support PNG format                                                                                                                                                       | ✅     |
| APP-PAGES-FAVICON-004                | Support modern SVG format                                                                                                                                                | ✅     |
| APP-PAGES-FAVICON-005                | Use relative file paths (prefix `./`)                                                                                                                                    | ✅     |
| APP-PAGES-FAVICON-006                | Enable quick favicon setup via single string property                                                                                                                    | ✅     |
| APP-PAGES-FAVICON-007                | Provide site branding in browser tabs                                                                                                                                    | ✅     |
| APP-PAGES-FAVICON-008                | Support both simple (`favicon`) and complete (`favicons`) configs                                                                                                        | ✅     |
| APP-PAGES-FAVICONSET-001             | Define browser icon (`rel="icon"`)                                                                                                                                       | ✅     |
| APP-PAGES-FAVICONSET-002             | Define Apple touch icon (`rel="apple-touch-icon"`)                                                                                                                       | ✅     |
| APP-PAGES-FAVICONSET-003             | Define Safari mask icon with color (`rel="mask-icon"`)                                                                                                                   | ✅     |
| APP-PAGES-FAVICONSET-004             | Specify icon dimensions for different contexts (`sizes`)                                                                                                                 | ✅     |
| APP-PAGES-FAVICONSET-005             | Specify MIME type (`type`)                                                                                                                                               | ✅     |
| APP-PAGES-FAVICONSET-006             | Define Safari pinned tab color (hex value)                                                                                                                               | ✅     |
| APP-PAGES-FAVICONSET-007             | Provide comprehensive multi-device icon support in one array                                                                                                             | ✅     |
| APP-PAGES-FAVICONSET-008             | An app that declares no favicon answers `/favicon.ico` with a neutral default icon and a cache header, and its pages load with no favicon error                          | ✅     |
| APP-PAGES-FAVICONSET-009             | An app that declares a favicon names only that icon in its pages and is never served the default icon in its place                                                       | ✅     |
| APP-PAGES-FAVICONSET-010             | With `install` declared, `/manifest.webmanifest` is generated from the app name, description and favicon set and linked from every page; without it there is no manifest | ✅     |
| APP-PAGES-FAVICONSET-011             | An installable app that declares no icon lists the neutral default icon in its manifest                                                                                  | ✅     |
| APP-PAGES-FAVICONSET-012             | A page whose favicon set links its own manifest keeps it, and is not given a second one                                                                                  | ✅     |
| APP-PAGES-META-FAVICONS-REGRESSION   | User can complete full simple-favicon + multi-device favicon workflow                                                                                                    | ✅     |
| APP-PAGES-FAVICON-009                | A `./` favicon reaches the file at the root of `public/` from a page served at a nested address                                                                          | ✅     |
| APP-PAGES-FAVICON-010                | A custom 404 page names its `./` favicon from the root of `public/` wherever it answers, three segments deep or one                                                      | ✅     |
| APP-PAGES-FAVICON-011                | A custom 404 page answering under a language prefix names its `./` favicon from the root of `public/`                                                                    | ✅     |
| APP-PAGES-FAVICON-012                | The static build writes its 404 page naming the `./` favicon from the root of `public/`, as it does for a page below the root                                            | ✅     |
| APP-PAGES-META-FAVICONS-REGRESSION-2 | A bilingual site shows its icon in every language                                                                                                                        | [ ]    |

### An installable app (`-010` … `-012`)

The top-level `install` key makes the engine serve `/manifest.webmanifest`, generated from the app itself: its `displayName` (else `name`), its `description`, the 192 and 512 pixel icons of the home page's favicon set, `start_url` and `scope` `/`. Every page links it; a catch-all page never shadows it, since no page path holds a `.`. An app with no icon lists the neutral default icon, so the manifest never names an address that answers 404. A page whose own favicon set links a hand-written manifest keeps it and is not given a second one. The offline shell the same key can register is its own story, `US-PAGES-META-INSTALL`.

```yaml
displayName: Riverside Studio
install:
  shortName: Studio
  display: standalone
```

### A `./` favicon from a nested address (`-009`)

`./favicon.svg` names a file at the root of `public/`: a `./` favicon reaches the file at the root of `public/` from every address a page answers at — a language prefix, a collection page, any depth. On a page served at the root the head may keep the `./` form (`-001`, `-005`), since both resolve to the same file there.

### A custom 404 page's favicon (`-010` … `-012`)

A page declared at `/404` answers every address nothing else claims, so it is shown at whatever the visitor asked for: `/x/y/z`, `/x`, `/fr/x`. Its own path sits at the root, but the address it is shown at does not, and a `./favicon.svg` written as is would make the browser look for `/x/y/favicon.svg`. So the not-found page names a `./` icon from the root of `public/` (`/favicon.svg`, under the mount base when there is one) at every address it answers (`-010`), under a language prefix too (`-011`). The static build's `404.html`, which a host serves at any missing address, follows the same rule as a page below the root (`-012`).

### Implementation References

- **Schema**: `src/domain/models/app/pages/meta/index.ts`

---

## Coverage Summary

| User Story             | Title                             | Spec Count | Status   |
| ---------------------- | --------------------------------- | ---------- | -------- |
| US-PAGES-META-FAVICONS | Favicons & Multi-Device App Icons | 24         | Complete |
| **Total**              |                                   | **24**     |          |
