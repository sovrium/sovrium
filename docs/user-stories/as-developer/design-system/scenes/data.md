# Design System — Scenes · Data

> **Feature Area**: Design System — visual-regression coverage of composed data scenes
> **Composition**: `specs/design-system/fixtures/reference-app.ts` (scene builders)
> **Seed data**: [`specs/design-system/fixtures/seed-data.ts`](../../../../../specs/design-system/fixtures/seed-data.ts)
> **E2E Specs**: [`specs/design-system/scenes/data/_contract.spec.ts`](../../../../../specs/design-system/scenes/data/_contract.spec.ts)
> **Decision**: [DEC-025](../../../decisions.md) — zero new schema primitives; customization via `app.design.*` only

---

## Overview

The data scenes consume the populated `tasks` / `events` / `kpis` /
`metrics` / `products` datasets to lock the rendered appearance of the
six data-density patterns a real app runs:

1. **`populated-data-table`** — paginated table with 10 rows on screen (20
   total), status pills, priority pills, owner column, and a "Page 1 of 2"
   indicator.
2. **`calendar-with-events`** — 7-day week grid with 14 events distributed
   across day columns (Mon-Sun). Events are colored by `kind` (meeting /
   review / planning / external / social).
3. **`kanban-board`** — 3 status columns (To do / In progress / Done) with
   5 cards each. Each card carries an ID, title, priority pill, and owner.
4. **`dashboard`** — 4 KPI tiles (MRR / active users / churn / NPS) with
   trend arrows, a 12-month revenue bar chart (utility-class heights), and
   a recent-activity feed.
5. **`gallery-grid`** — 4-column product grid with 12 tiles. Image
   placeholders are theme-aware solid tints (no inline `style` props per
   DEC-025).
6. **`timeline-with-events`** — vertical activity timeline with 8 entries
   (day + time + kind glyph + duration).

Every scene is composed from component types the schema already has
(`container`, `text`, `card`, `separator`) painted with theme-aware className
strings. **No new schema primitives are introduced** (DEC-025). All
populated rows come from `seed-data.ts`.

## US-DESIGN-SYSTEM-SCENES-DATA: Data scenes render consistently against v1

**As a** schema author,
**I want to** see populated data scenes render identically every time my
app deploys,
**so that** any theme-engine change, compiler tweak, or token redefinition
that breaks v1 inheritance on real data surfaces — paginated tables,
calendars, Kanban columns, KPI tiles, chart bars, gallery tiles, activity
timelines — is caught before it reaches production.

### Source-of-truth acceptance criterion

> **OKLCH tokens declared in `src/infrastructure/css/theme/default-theme-layer.ts`
> (`V1_TOKEN_LAYER`) are the source of truth for the default Sovrium design
> system. Data scenes render exclusively via theme-aware className strings
> on the catalog primitives (`container`, `text`, `card`, `separator`) and
> consume rows from `specs/design-system/fixtures/seed-data.ts`
> (`tasks` / `events` / `kpis` / `metrics` / `products`) — no new schema
> primitives, no per-instance style props, no inlined data values.**

### Composition

Each scene gets its own dedicated page on the design-system reference app
at `/scenes/data/{scene-name}`. Pages are composed from `container` /
`text` / `card` / `separator` primitives only; the carrier prop is always
`props.className`. Status pills, priority pills, KPI trend arrows, calendar
event chips, chart bars (utility-class height ladder), gallery tile tones,
and timeline kind glyphs are all factored as small helper functions in
`reference-app.ts` so the six scenes stay visually consistent.

```typescript
// EXCERPT — see reference-app.ts for the full composition
const populatedDataTablePage = buildScenePage({
  category: 'data',
  sceneName: 'populated-data-table',
  title: 'populated-data-table',
  tagline: 'table with 10 rows + pagination indicator (20 total tasks).',
  scene: populatedDataTableScene(),
})
```

### Acceptance Criteria

| Spec ID                                                                                  | Criterion                                                                                                                                            | Status |
| ---------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-DESIGN-SYSTEM-SCENE-POPULATED-DATA-TABLE-001                                         | populated-data-table scene renders v1-styled paginated table with 10 rows + status pills + priority pills + pagination indicator in light + dark     | ✅     |
| APP-DESIGN-SYSTEM-SCENE-CALENDAR-WITH-EVENTS-001                                         | calendar-with-events scene renders v1-styled 7-day week grid with 14 events distributed across day columns + kind-tinted event chips in light + dark | ✅     |
| APP-DESIGN-SYSTEM-SCENE-KANBAN-BOARD-001                                                 | kanban-board scene renders v1-styled 3-column board (To do · In progress · Done) with 5 cards per column + status pill footers in light + dark       | ✅     |
| APP-DESIGN-SYSTEM-SCENE-DASHBOARD-001                                                    | dashboard scene renders v1-styled 4-KPI tile row + 12-month chart (utility-class height ladder) + recent-activity feed in light + dark               | ✅     |
| APP-DESIGN-SYSTEM-SCENE-GALLERY-GRID-001                                                 | gallery-grid scene renders v1-styled 4-column product grid (12 tiles) with theme-aware tone placeholders + title + price + ID footer in light + dark | ✅     |
| APP-DESIGN-SYSTEM-SCENE-TIMELINE-WITH-EVENTS-001                                         | timeline-with-events scene renders v1-styled 8-entry vertical timeline with day + time + kind glyph + duration in light + dark                       | ✅     |
| APP-DESIGN-SYSTEM-SCENE-DATA-REGRESSION                                                  | User can navigate to each `/scenes/data/{name}` page and see the canonical v1 rendering in both light and dark modes                                 | ✅     |
| Each `APP-DESIGN-SYSTEM-SCENE-<NAME>-001` row corresponds to one                         |
| `@spec test(…)` in                                                                       |
| [`_contract.spec.ts`](../../../../../specs/design-system/scenes/data/_contract.spec.ts). |
| The `-REGRESSION` row corresponds to the consolidated `@regression` test                 |
| that produces the canonical PNG baselines.                                               |

### Implementation References

- **Spec file**: [`specs/design-system/scenes/data/_contract.spec.ts`](../../../../../specs/design-system/scenes/data/_contract.spec.ts)
- **Reference app**: [`specs/design-system/fixtures/reference-app.ts`](../../../../../specs/design-system/fixtures/reference-app.ts) (see `buildScenePage`, `populatedDataTableScene`, `calendarWithEventsScene`, `kanbanBoardScene`, `dashboardScene`, `galleryGridScene`, `timelineWithEventsScene`)
- **Seed data**: [`specs/design-system/fixtures/seed-data.ts`](../../../../../specs/design-system/fixtures/seed-data.ts) (`seedData.tasks`, `seedData.events`, `seedData.kpis`, `seedData.metrics`, `seedData.products`)
- **Theme layer**: `src/infrastructure/css/theme/default-theme-layer.ts` (`V1_TOKEN_LAYER`, `ROLE_TOKEN_BRIDGE`)
- **Decision**: [DEC-025](../../../decisions.md)
- **Parent index**: [`scenes/index.md`](./index.md)
