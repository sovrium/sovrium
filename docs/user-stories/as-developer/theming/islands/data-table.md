# Island Theming — Data Table

> **Feature Area**: Theming - Prebuilt Island Token Consumption
> **Schema**: `src/infrastructure/css/theme/default-theme-layer.ts`
> **E2E Specs**: `specs/design-system/component-types/data/data-table.spec.ts`

---

## Overview

The prebuilt `table` island consumes the design-system v1 default token layer so it renders a fully styled surface with **zero theme configuration**, and recolors when an author supplies semantic tokens (`border`, `primary`). This locks the cross-cutting styling guarantee for the largest prebuilt island: a zero-config table is never transparent/unstyled, and author surface intent flows through its chrome — a card frame drawn in the `border` role, and a header separated from the body by the header cell's bottom rule, drawn as shadcn/ui's `TableHead` draws it: in the `border` role, under a label in the `foreground` role.

The header carries **no background fill** (ADR-045). The separation guarantee is therefore that the rule EXISTS — a non-zero width, in the `border` role, so a retheme moves it with the frame — not that a fill is present. A band is authorable through `design.components.table.parts.headerRow` for an author who wants it back.

---

## US-THEMING-ISLANDS-DATA-TABLE-SURFACE: Data Table Theming Guarantees

**As a** developer,
**I want to** drop a `table` component onto a page and have it render a fully styled, themeable surface,
**so that** the table looks finished with zero theme config, and my author `border`/`primary` tokens recolor its chrome and selection state without per-instance styling.

### Configuration

```yaml
design:
  colors:
    primary: '#7c3aed'
    border: '#cccccc'
pages:
  - name: orders
    path: /
    components:
      - type: table
        dataSource:
          table: orders
        selection:
          mode: multiple
```

### Acceptance Criteria

| Spec ID                              | Criterion                                                                                                                                                                                      | Status |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-DESIGN-SYSTEM-COMPONENT-DATA-001 | Zero-config `table` renders a non-transparent, styled surface, its header separated by a rule in the `border` role under a label in the `foreground` role, as shadcn/ui's `TableHead` draws it | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-DATA-002 | Author `border` + `primary` tokens recolor the table chrome: the frame and the header's separating rule both follow `border`, and a selected row repaints to a real surface                    | ✅     |

### Implementation References

- **Schema**: `src/infrastructure/css/theme/default-theme-layer.ts`
- **E2E Spec**: `specs/design-system/component-types/data/data-table.spec.ts`

---

## US-THEMING-ISLANDS-DATA-TABLE-PANELS: Data Table Interior Panel Theming Guarantees

**As a** developer,
**I want to** open any of the table's interior panels (filter, sort, bulk-actions, pagination, inline editor, import-CSV) and have each render a fully styled, themeable surface,
**so that** every panel looks finished with zero theme config, and my author `primary` tokens recolor each panel's canonical action surface without per-instance styling.

The table's interior panels are NOT standalone islands — they render inside the table and open via a control composed beside the grid (a filter bar, an Import button), row selection or cell double-click. Each panel consumes the design-system v1 default token layer: overlays/menus/dialogs paint a neutral `bg-background-raised` / `bg-background-overlay` surface, action CTAs paint `bg-primary`, the bulk-actions bar tints `bg-primary-subtle`, the inline editor outlines `border-primary`, and the pagination footer borders `border-border`.

### Configuration

```yaml
design:
  colors:
    primary: '#7c3aed'
    border: '#cccccc'
pages:
  - name: orders
    path: /
    components:
      - type: table
        dataSource:
          table: orders
        selection:
          mode: multiple
        pagination:
          pageSize: 25
        columns:
          - field: name
            editable: true
        bulkActions:
          - label: Mark shipped
            action:
              type: crud
              operation: update
              table: orders
```

### Acceptance Criteria

| Spec ID                              | Criterion                                                                                     | Status |
| ------------------------------------ | --------------------------------------------------------------------------------------------- | ------ |
| APP-DESIGN-SYSTEM-COMPONENT-DATA-008 | Opening the filter bar composed above the grid paints a non-transparent popover surface       | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-DATA-009 | An author border token redraws the outline of the filter bar popover's Add a condition button | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-DATA-018 | Selecting a row reveals a non-transparent bulk-actions bar                                    | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-DATA-019 | Author `primary` token tints the bulk-actions bar surface                                     | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-DATA-020 | The pagination footer renders a visible top border                                            | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-DATA-021 | Double-clicking an editable cell renders a styled inline editor (`border-primary`)            | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-DATA-022 | Author `primary` token recolors the inline editor border                                      | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-DATA-023 | Opening the import-CSV dialog paints a non-transparent overlay surface                        | ✅     |

### Implementation References

- **Schema**: `src/infrastructure/css/theme/default-theme-layer.ts`
- **E2E Spec**: `specs/design-system/component-types/data/data-table-panels.spec.ts`
