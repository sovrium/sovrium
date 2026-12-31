# Design System — Composed scenes

> **Feature Area**: Design System — visual-regression coverage of realistic compositions with seeded data
> **Status**: Complete — 18 scenes in four categories
> **Per-category user stories**:
>
> - [forms.md](./forms.md) (4 scenes)
> - [data.md](./data.md) (6 scenes)
> - [navigation.md](./navigation.md) (4 scenes)
> - [layouts.md](./layouts.md) (4 scenes)

> **Decision**: [DEC-025](../../../decisions.md)

---

## Overview

The composed scenes lock the rendered appearance of realistic composed scenes — populated data tables, calendars with events, kanban boards, dashboards, forms, navigation shells, layout templates — wired to a shared seeded dataset. Scenes exercise compositions of multiple components against representative data, the way a designer iterates on real screens (not isolated primitives).

The per-scene user stories live in one file per category, listed above.

## Architectural rules

Every story in this file inherits the rules from [the design-system index](../index.md) and [DEC-025](../../../decisions.md):

1. No new schema primitives.
2. No per-instance style props.
3. Theming-layer extensions are the only acceptable lever when a scene composition does not inherit v1 correctly.
4. OKLCH tokens declared in `src/infrastructure/css/theme/default-theme-layer.ts` are the source of truth.

## Seed data

The scenes share a seed-data fixture at `specs/design-system/fixtures/seed-data.ts` containing 5–7 reusable datasets:

| Dataset    | Approximate size  | Used by                          |
| ---------- | ----------------- | -------------------------------- |
| `users`    | ~10 records       | sidebar avatars, mention pickers |
| `tasks`    | ~20 (with status) | table, kanban                    |
| `events`   | ~14 (1 week)      | calendar                         |
| `kpis`     | ~4 (with delta)   | dashboard                        |
| `products` | ~12               | gallery                          |
| `navItems` | sidebar items     | sidebar-app, header-with-search  |
| `metrics`  | time series       | dashboard charts                 |

Defining each dataset ONCE and referencing from many scenes keeps the snapshots realistic and consistent.

## Category coverage

| Category   | Scenes                                                                                                      | Spec subdir                              |
| ---------- | ----------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| forms      | 4 (contact-form, settings-form, multi-step-form, search-filter-form)                                        | `specs/design-system/scenes/forms/`      |
| data       | 6 (populated-data-table, calendar-with-events, kanban-board, dashboard, gallery-grid, timeline-with-events) | `specs/design-system/scenes/data/`       |
| navigation | 4 (sidebar-app, header-with-search, breadcrumb-deep, tab-navigation)                                        | `specs/design-system/scenes/navigation/` |
| layouts    | 4 (auth-layout, empty-state, error-page, app-shell)                                                         | `specs/design-system/scenes/layouts/`    |

The `app-shell` scene is the master composition: it assembles the sidebar items, a top header bar and the `kpis` dataset as a 2x2 grid, demonstrating that the catalog primitives compose into a complete app shell without any new schema concept.
