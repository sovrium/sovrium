# Island Theming — Data Views (Kanban)

> **Feature Area**: Theming - Prebuilt Island Token Consumption
> **Schema**: `src/infrastructure/css/theme/default-theme-layer.ts`
> **E2E Specs**: `specs/design-system/component-types/data/data-views.spec.ts`

---

## Overview

The prebuilt `kanban` and `timeline` data-view islands consume the design-system v1 default token layer so their surfaces render fully styled with **zero theme configuration**, and recolor when an author supplies a semantic `border` token. Kanban column surfaces use `bg-background-subtle`, card surfaces use `bg-background-raised`, and card borders bridge `border-border` → `--color-border`. The timeline wrapper (`[data-component="data-timeline"]`, `data-slot="timeline"`) is drawn on the card surface: the card ground, edged by a faint ring in the foreground colour rather than a border, as shadcn/ui draws a Card.

---

## US-THEMING-ISLANDS-DATA-VIEWS: Data Views Theming Guarantees

**As a** developer,
**I want to** drop a `kanban` data-view onto a page and have its columns and cards render fully styled and themeable,
**so that** the board looks finished with zero theme config, and my author `border` token recolors the card chrome without per-instance styling.

### Configuration

```yaml
design:
  colors:
    primary: '#7c3aed'
    border: '#cccccc'
pages:
  - name: board
    path: /
    components:
      - type: kanban
        dataSource:
          table: tasks
```

### Acceptance Criteria

| Spec ID                              | Criterion                                                                                        | Status |
| ------------------------------------ | ------------------------------------------------------------------------------------------------ | ------ |
| APP-DESIGN-SYSTEM-COMPONENT-DATA-004 | Zero-config kanban draws each card on the card ground, edged by a ring rather than a border      | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-DATA-006 | An author `card` colour recolors the kanban card surface                                         | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-DATA-005 | Zero-config timeline renders on the card surface, edged by a faint ring rather than a border     | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-DATA-007 | An author `card` colour recolors the timeline surface                                            | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-DATA-003 | Zero-config calendar renders a styled FullCalendar shell (FullCalendar themes via `--fc-*` vars) | ✅     |

### The timeline on the shadcn/ui anatomy

The timeline wrapper is drawn on shadcn/ui's card surface, as the Card is: the card ground (`--card`), rounded, and edged by a ring in the foreground colour at a tenth of its strength. It draws no border: `-005` reads the card ground and the ring, and `-007` proves an author `card` colour recolors the surface.

### Implementation References

- **Schema**: `src/infrastructure/css/theme/default-theme-layer.ts`
- **E2E Spec**: `specs/design-system/component-types/data/data-views.spec.ts`

### The board on the shadcn/ui anatomy

A board card is drawn as shadcn/ui's Card in its small size: the card ground (`--card`), rounded, edged by a ring in the foreground colour at a tenth of its strength. It draws no border: `-004` reads the card ground and the ring, and `-006` proves an author `card` colour recolors the card. The column stays a well on a translucent muted surface.
