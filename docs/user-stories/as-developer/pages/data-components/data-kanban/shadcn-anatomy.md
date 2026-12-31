# Data Kanban — On the shadcn/ui Anatomy

> **Feature Area**: Pages - Kanban Board Component (drawing)
> **Schema**: `src/domain/models/app/pages/components/component-types/data/kanban/schema.ts`
> **E2E Specs**: `specs/pages/data-components/data-kanban/shadcn-anatomy.spec.ts`

---

## Overview

shadcn/ui ships no Kanban board, so a board is drawn in its vocabulary — the Card, the Badge, the colour roles and the `data-slot` naming — and keeps every behaviour of `US-PAGES-DATA-COMPONENTS-DATA-KANBAN`.

---

## US-PAGES-DATA-COMPONENTS-DATA-KANBAN-SHADCN-ANATOMY: Draw a board in shadcn/ui's vocabulary

**As a** developer,
**I want to** have a board drawn in shadcn/ui's vocabulary, its parts named,
**so that** a board reads as part of the same system as every other surface of the app, and its parts can be found by name.

### Acceptance Criteria

| Spec ID                             | Criterion                                                                                                                                                                                                      | Status |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-KANBAN-051                | Name the board's parts as shadcn/ui's vocabulary does — each column, its header, its count as a secondary badge, each card as a small Card, and an empty column's message — beside the names they already had  | ✅     |
| APP-PAGES-KANBAN-052                | Paint a board card on the card surface, edged by a faint ring rather than a border, and an empty column's message in the muted foreground                                                                      | ✅     |
| APP-PAGES-KANBAN-053                | While a card is dragged it is marked as dragging and drawn with a ring, and the place it would land is outlined with a dashed rule in the ring colour                                                          | ✅     |
| APP-PAGES-KANBAN-060                | A `badge` in a card's `children` is painted with its `badgeVariant` and its `props.className`, as the same badge written on the page is; one naming no tone keeps the secondary tone of the card's other chips | ✅     |
| APP-PAGES-KANBAN-ANATOMY-REGRESSION | A recruiter reads a hiring board drawn in shadcn/ui's vocabulary and moves a candidate across it                                                                                                               | ✅     |

shadcn/ui ships no board, so the board is drawn in its vocabulary, and each part is named on `data-slot` beside its own attribute (`-051`):

- `kanban-column` on each column, beside `data-column` — a rounded well on the muted surface, holding its cards with a small gap;
- `kanban-column-header` on the column's header, holding the column's value and its record count as a `badge` in the secondary variant; a swimlane's header is drawn the same way;
- `card` on each card, beside `data-card`, in the small size;
- `kanban-column-empty` on an empty column's `emptyColumnMessage`, centred and written in the muted foreground.

A card is painted on the card ground and edged by a ring in the foreground colour at a tenth of its strength, never a border (`-052`, and `APP-DESIGN-SYSTEM-COMPONENT-DATA-004` / `-006` in `US-THEMING-ISLANDS-DATA-VIEWS`). While a card is dragged it carries `data-dragging` and is drawn with a ring in the ring colour and a large shadow, without tilting; the place it would land, `data-role="kanban-placeholder"`, is outlined with a dashed rule in the ring colour (`-053`).

A `badge` in a card's `children` is drawn as the page's badge is: its `badgeVariant` names its tone and its `props.className` is added after it (`-060`). A card badge naming no tone keeps the secondary tone, the tone of the column count and of a footer badge. The same rule holds for a gallery card, which draws its children the same way.

### Implementation References

- **Island**: `src/presentation/islands/kanban/` (`kanban-column.tsx`, `kanban-cell.tsx`, `kanban-card-view.tsx`)
- **Theming**: `US-THEMING-ISLANDS-DATA-VIEWS` (`APP-DESIGN-SYSTEM-COMPONENT-DATA-004`, `-006`)
