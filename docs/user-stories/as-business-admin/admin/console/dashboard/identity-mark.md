# US-ADMIN-CONSOLE-DASHBOARD-IDENTITY-MARK: The console names and marks the app it administers

> **Feature Area**: Native Admin Dashboard — Data console shell (identity)
> **Schemas** (no new key — a rendering rule over existing ones):
>
> - `src/domain/models/app/display-name.ts` — the root `displayName`, read through `$app.label`
> - `src/domain/models/app/design/logo.ts` — `design.logo` (`src`, `srcDark`, `alt`)
>
> **E2E Specs**: `specs/admin/console/dashboard/identity-mark.spec.ts`
> **Status**: `[x]` Complete

---

## Overview

An operator running two instances side by side needs to tell at a glance which one a tab is.

The rule: the console's sidebar head draws the app's `design.logo` when one is declared; otherwise a **monogram** of the display name, beside the display name in text. The sign-in card draws the same mark. The display name is `$app.label`: the root `displayName` when declared, else the `name` title-cased.

Under a mount, `design.logo` and `displayName` are the hosting app's — which is the app being administered.

## US-ADMIN-CONSOLE-DASHBOARD-IDENTITY-MARK: Show the administered app's name and mark in the console chrome and on its sign-in card

**As a** Sovrium operator,
**I want to** see my app's own name and logo — or a monogram of its name when it declares no logo — in the console's sidebar, its breadcrumb and its sign-in card,
**so that** I always know which app I am administering and the console reads as part of my product.

### The monogram

The first letter of the display name's first word and of its last word, uppercased; one letter for a one-word name. Words are split on spaces, `-` and `_`, so the slug fallback `acme-crm` gives `AC` like `Acme CRM` does. The monogram is decoration: the display name beside it is the accessible name, so the monogram is hidden from assistive technology and never announced twice.

### Acceptance Criteria

| Spec ID                           | Criterion                                                                                                                                                                                     | Status |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| ADMIN-DASHBOARD-IDENTITY-MARK-001 | With `design.logo` declared, the sidebar head draws that logo (its `src` on a light scheme and its `srcDark` on a dark one when declared), named by its `alt`, beside the display name        | ✅     |
| ADMIN-DASHBOARD-IDENTITY-MARK-002 | Without `design.logo`, the sidebar head draws a monogram of the display name (`Acme CRM` reads `AC`, a one-word name one letter), hidden from assistive technology, beside the name in text   | ✅     |
| ADMIN-DASHBOARD-IDENTITY-MARK-003 | The sidebar head and the breadcrumb root print the declared `displayName`; without one they print the `name` title-cased                                                                      | ✅     |
| ADMIN-DASHBOARD-IDENTITY-MARK-004 | The sign-in card draws the same mark as the sidebar head (the app's logo, or its monogram) and the app's display name, in place of Sovrium's mark                                             | ✅     |
| ADMIN-DASHBOARD-IDENTITY-MARK-005 | In both schemes the sidebar's primary and ring are the app's own primary and ring, and the brand tile behind the monogram is painted in that primary, never the registry's stock blue in dark | ✅     |
| ADMIN-DASHBOARD-IDENTITY-MARK-006 | An app declaring no version draws no version node beside its name, and an app declaring one reads v and that version as text                                                                  | ✅     |
| ADMIN-DASHBOARD-IDENTITY-MARK-007 | With text at 200 % the role badge grows with its text instead of clipping it in a fixed box                                                                                                   | ✅     |
| ADMIN-DASHBOARD-IDENTITY-MARK-008 | The console config holds no arbitrary pixel or rem text size                                                                                                                                  | ✅     |

### The brand tile's colour (`-005`)

The tile behind the monogram is painted with the sidebar's primary, and the sidebar's ring outlines its focused rows. Both are tokens of their own in the design system. The criterion reads the resolved colours, not the class names: in each scheme the sidebar's primary is the app's primary and its ring the app's ring, and the tile's ground is that primary. The platform half — every sidebar, not only the console's — is `APP-THEME-DARK-COLORS-008`.

### Implementation References

- **Schema**: `src/domain/models/app/display-name.ts`, `src/domain/models/app/design/logo.ts`
- **Helper**: `src/domain/models/app/display-name-service.ts` (`displayNameOf`)
- **Frame**: `src/admin/config/components/console-shell.ts` — the sidebar header that draws the identity row
- **Decision**: `docs/user-stories/decisions.md` → DEC-611 point 3
- **E2E Spec**: `specs/admin/console/dashboard/identity-mark.spec.ts` (`-001` … `-005` + `-REGRESSION`)

## Out of scope

- Uploading or editing a logo from the console: the console edits no config.
- The Sovrium mark route (`/assets/brand/sovrium/…`): it stays served, see `US-ADMIN-DASHBOARD-LOGIN`.

## Dependencies

- **`US-THEMING-DARK-COLOR-OVERRIDES`** — the sidebar tokens following the app's colours (`APP-THEME-DARK-COLORS-008`).

- **`US-APP-SCHEMA-APP-METADATA-005`** — the `displayName` key.
- **`US-ADMIN-DASHBOARD-LOGIN`** — the sign-in card; `-004` here owns its mark.
