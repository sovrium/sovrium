# App Metadata Configuration

> **Feature Area**: App Schema - Metadata Properties
> **Schema**: `src/domain/models/app/name.ts`, `src/domain/models/app/version.ts`, `src/domain/models/app/description.ts`, `src/domain/models/app/badge/badge.ts`, `src/domain/models/app/display-name.ts`
> **E2E Specs**: `specs/api/app-metadata/app-name.spec.ts`, `specs/api/app-metadata/app-version.spec.ts`, `specs/api/app-metadata/app-description.spec.ts`, `specs/api/app-metadata/app-badge.spec.ts`, `specs/api/app-metadata/app-display-name.spec.ts`

---

## Overview

Sovrium applications have core metadata properties that define the app's identity: name, version, and description. These properties are displayed on the homepage and affect the overall branding and SEO of the application. A fourth identity-adjacent property, `badge`, controls the default-on "Built with Sovrium" attribution pill rendered on every page.

---

## US-APP-SCHEMA-APP-METADATA-001: App Name

**As a** developer,
**I want to** define a name for my application,
**so that** users can identify the application and the name appears in the page title and heading.

### Configuration

```yaml
name: my-awesome-app # Required, kebab-case
```

### Acceptance Criteria

| Spec ID             | Criterion                                          | Status |
| ------------------- | -------------------------------------------------- | ------ |
| APP-NAME-001        | App name displays in h1 heading                    | ✅     |
| APP-NAME-002        | App name shows in page title with Sovrium branding | ✅     |
| APP-NAME-003        | Single-character name displays correctly           | ✅     |
| APP-NAME-004        | Long name (214 chars) displays without truncation  | ✅     |
| APP-NAME-005        | Exactly one h1 element exists on page              | ✅     |
| APP-NAME-006        | h1 is the first heading level on page              | ✅     |
| APP-NAME-007        | h1 heading is centered horizontally                | ✅     |
| APP-NAME-008        | h1 heading is visible and not hidden               | ✅     |
| APP-NAME-009        | Text content exactly matches input                 | ✅     |
| APP-NAME-010        | Uses TypographyH1 component styling                | ✅     |
| APP-NAME-011        | Different app names display in independent runs    | ✅     |
| APP-NAME-012        | Complex name meets all display requirements        | ✅     |
| APP-NAME-REGRESSION | User can complete full name workflow               | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/name.ts`

---

## US-APP-SCHEMA-APP-METADATA-002: App Version

**As a** developer,
**I want to** specify a version for my application,
**so that** users can see the current version and track releases.

### Configuration

```yaml
name: my-app
version: 1.0.0 # Optional, SemVer format
# version: 1.0.0-beta.1  # Pre-release version
# version: 1.0.0+build.123  # Version with build metadata
```

### Acceptance Criteria

| Spec ID                | Criterion                                                | Status |
| ---------------------- | -------------------------------------------------------- | ------ |
| APP-VERSION-001        | Version badge displays correct version for simple SemVer | ✅     |
| APP-VERSION-002        | No version badge when version property is missing        | ✅     |
| APP-VERSION-003        | Pre-release version displays exactly as specified        | ✅     |
| APP-VERSION-004        | Version with build metadata displays intact              | ✅     |
| APP-VERSION-005        | Complete version string with pre-release and build       | ✅     |
| APP-VERSION-006        | Badge displays before (above) the app name heading       | ✅     |
| APP-VERSION-007        | Version badge has proper accessibility attributes        | ✅     |
| APP-VERSION-REGRESSION | User can complete full version workflow                  | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/version.ts`

---

## US-APP-SCHEMA-APP-METADATA-003: App Description

**As a** developer,
**I want to** provide a description for my application,
**so that** users understand the purpose of the application at a glance.

### Configuration

```yaml
name: my-app
description: A powerful application for managing tasks and projects
```

### Acceptance Criteria

| Spec ID                    | Criterion                                                | Status |
| -------------------------- | -------------------------------------------------------- | ------ |
| APP-DESCRIPTION-001        | Description displays below app name                      | ✅     |
| APP-DESCRIPTION-002        | No description element when property is missing          | ✅     |
| APP-DESCRIPTION-003        | Description renders AFTER h1 title in DOM order          | ✅     |
| APP-DESCRIPTION-004        | Special characters display correctly                     | ✅     |
| APP-DESCRIPTION-005        | Unicode characters and emojis display correctly          | ✅     |
| APP-DESCRIPTION-006        | Long description wraps properly and remains visible      | ✅     |
| APP-DESCRIPTION-007        | No description element when description is empty         | ✅     |
| APP-DESCRIPTION-008        | Description renders as a paragraph element               | ✅     |
| APP-DESCRIPTION-009        | Description is centered horizontally                     | ✅     |
| APP-DESCRIPTION-010        | Description displays in viewport                         | ✅     |
| APP-DESCRIPTION-011        | Text displays exactly as input without transformation    | ✅     |
| APP-DESCRIPTION-012        | Elements display in order: version - title - description | ✅     |
| APP-DESCRIPTION-013        | Full description displays without truncation             | ✅     |
| APP-DESCRIPTION-014        | HTML tags are escaped and display as text                | ✅     |
| APP-DESCRIPTION-015        | Appropriate spacing between title and description        | ✅     |
| APP-DESCRIPTION-REGRESSION | User can complete full description workflow              | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/description.ts`

---

## US-APP-SCHEMA-APP-METADATA-004: App Badge

**As a** developer,
**I want to** control the "Built with Sovrium" badge with a single boolean, and choose whether it floats or sits in a footer line,
**so that** my app carries the default attribution pill out of the box, it never covers my content, and I can remove it forever with one free config line.

The badge is a small static link pill rendered bottom-right by default on every page (app pages, the default homepage, error pages, standalone form pages). It is pure SSR chrome — a single `<a>` element with **zero telemetry** (no beacon, no pixel, no client JS) — linking dofollow to `https://sovrium.com?ref=badge`. Its label follows the page's active locale through an internal platform map (en "Built with Sovrium", fr "Construit avec Sovrium", English fallback); the text is not customizable (trademark clarity). Removal is free forever — never license-gated (WordPress-style sovereignty proof point). The `/_admin` operator console is hard-coded badge-free regardless of the config.

**Placement.** By default the badge floats: it is pinned to the bottom-right corner of the window and sits over whatever is there. On a page whose last row holds content — a form's submit button, a table's pager, a card grid — it covers it. The object form `badge: { placement: 'footer' }` keeps the badge shown but renders it as a static line inside a `<footer>` landmark placed after the page's `<main>`, in the document flow, so it can never overlap anything. `placement: 'floating'` (or `badge: {}`) is the default.

### Configuration

```yaml
name: my-app
# badge omitted → shown (default), floating bottom-right
# badge: true   → shown (explicit), floating bottom-right
# badge: false  → removed — free, one line, forever
badge:
  placement: footer # shown, as a line in a footer after the page content
```

### Acceptance Criteria

| Spec ID                        | Criterion                                                                                                                                                                                                                                         | Status |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-BADGE-001                  | Badge displays by default when property is omitted                                                                                                                                                                                                | ✅     |
| APP-BADGE-002                  | Badge displays when explicitly enabled with `badge: true`                                                                                                                                                                                         | ✅     |
| APP-BADGE-003                  | Badge is removed entirely with `badge: false`                                                                                                                                                                                                     | ✅     |
| APP-BADGE-004                  | Badge label follows the page's active locale (en/fr)                                                                                                                                                                                              | ✅     |
| APP-BADGE-005                  | Badge is a dofollow link to sovrium.com with safe attributes                                                                                                                                                                                      | ✅     |
| APP-BADGE-006                  | Badge displays on the 404 error page                                                                                                                                                                                                              | ✅     |
| APP-BADGE-007                  | Badge never displays on the /_admin operator console                                                                                                                                                                                              | ✅     |
| APP-BADGE-008                  | Badge stays visible and contrast-adapted in dark theme                                                                                                                                                                                            | ✅     |
| APP-BADGE-009                  | With `placement: footer` the badge renders as a line after `<main>`, outside any `<footer>` element, and overlaps no content                                                                                                                      | ✅     |
| APP-BADGE-010                  | With `placement: floating` the badge stays pinned bottom-right, as by default                                                                                                                                                                     | ✅     |
| APP-BADGE-011                  | `sovrium validate` refuses an unknown placement and names the `placement` property                                                                                                                                                                | ✅     |
| APP-BADGE-REGRESSION           | User can complete full badge workflow                                                                                                                                                                                                             | ✅     |
| APP-BADGE-PLACEMENT-REGRESSION | User can choose where the badge sits                                                                                                                                                                                                              | [ ]    |
| APP-BADGE-012                  | A toast on an app page rises above the floating badge without covering it and stays in the bottom-right corner; without a badge it keeps its place near the bottom edge                                                                           | ✅     |
| APP-BADGE-013                  | The success toast of a hosted form page does not cover the floating badge                                                                                                                                                                         | ✅     |
| APP-BADGE-014                  | With `placement: footer`, a page laid out as a window-high sidebar shell keeps a single scroll: the badge closes the scrolling inset instead of adding a page scroll below the shell, and overlaps no content                                     | ✅     |
| APP-BADGE-015                  | With `placement: footer`, a window-high sidebar shell written once as an `app.components` template and placed by `$ref`, the page's content passed into its `$children` slot, keeps a single scroll: the badge closes the shell's scrolling inset | ✅     |
| APP-BADGE-TOAST-REGRESSION     | Toasts never cover the floating badge                                                                                                                                                                                                             | [ ]    |

### Implementation References

- **Schema**: `src/domain/models/app/badge/badge.ts`
- **Renderer**: `src/presentation/render/page/sovrium-badge.tsx` (locale labels: `src/presentation/render/page/badge-labels.ts`)

---

## US-APP-SCHEMA-APP-METADATA-005: App Display Name

**As a** developer,
**I want to** declare the name people read beside the identifier `name`,
**so that** the console, the sign-in card and my default page print `Acme CRM` instead of `acme-crm`.

`name` is an identifier: lowercase, URL-safe, and the root of the hosted address, the MCP tool prefix and the analytics site key, so it cannot also carry capitals, accents or spaces. `$app.label` title-cases it, which cannot spell an acronym or an accent. `displayName` is the name people read; absent, every surface prints what it printed before.

### Configuration

```yaml
name: acme-crm
displayName: Acme CRM
```

One line, not blank, no surrounding space, at most 100 characters.

### Acceptance Criteria

| Spec ID                       | Criterion                                                                                     | Status |
| ----------------------------- | --------------------------------------------------------------------------------------------- | ------ |
| APP-DISPLAY-NAME-001          | The default home page heading and title print the declared display name                       | ✅     |
| APP-DISPLAY-NAME-002          | Without a display name the home page prints the name exactly as declared                      | ✅     |
| APP-DISPLAY-NAME-003          | A display name spanning two lines is refused at boot                                          | ✅     |
| APP-DISPLAY-NAME-004          | Account emails carry the display name in subject, text and sender, never the identifier       | ✅     |
| APP-DISPLAY-NAME-005          | The form password prompt and the two-step enrolment notice name the app by its display name   | ✅     |
| APP-DISPLAY-NAME-REGRESSION   | The app prints its name verbatim when it declares no display name, and refuses a two-line one | ✅     |
| APP-DISPLAY-NAME-REGRESSION-2 | The app prints its declared display name on the default home page                             | ⏳     |

`$app.label` resolving to the display name is criterion `APP-PAGES-APP-VARS-013` of `US-PAGES-CREATING-PAGES-APP-VARS`; the console's use of it is `US-ADMIN-CONSOLE-DASHBOARD-IDENTITY-MARK`.

### Implementation References

- **Schema**: `src/domain/models/app/display-name.ts`
- **Helper**: `src/domain/models/app/display-name-service.ts` → `displayNameOf(app)` (`displayName`, else `name` verbatim)
- **E2E Spec**: `specs/api/app-metadata/app-display-name.spec.ts`

---

## Regression Tests

| Spec ID                          | Workflow                                         | Status |
| -------------------------------- | ------------------------------------------------ | ------ |
| `APP-NAME-REGRESSION`            | App name displays correctly in all scenarios     | ✅     |
| `APP-VERSION-REGRESSION`         | Version badge displays with all version formats  | ✅     |
| `APP-DESCRIPTION-REGRESSION`     | Description displays with various content types  | ✅     |
| `APP-BADGE-REGRESSION`           | Badge polarity, locale, error and admin surfaces | ✅     |
| `APP-BADGE-PLACEMENT-REGRESSION` | Badge placement: footer line and floating pill   | ✅     |
| `APP-DISPLAY-NAME-REGRESSION`    | Display name, its fallback and its refusal       | [ ]    |

---

## Coverage Summary

| User Story          | Title            | Spec Count | Status   |
| ------------------- | ---------------- | ---------- | -------- |
| US-APP-METADATA-001 | App Name         | 13         | Complete |
| US-APP-METADATA-002 | App Version      | 8          | Complete |
| US-APP-METADATA-003 | App Description  | 16         | Complete |
| US-APP-METADATA-004 | App Badge        | 13         | Complete |
| US-APP-METADATA-005 | App Display Name | 4          | Partial  |
| **Total**           |                  | **54**     |          |
