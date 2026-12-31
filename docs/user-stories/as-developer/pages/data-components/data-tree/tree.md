# Tree

> **Feature Area**: Pages - Data Components
> **Schema**: `src/domain/models/app/pages/components/component-types/data/tree/fields.ts`
> **E2E Specs**: `specs/pages/data-components/data-tree/tree.spec.ts`
> **Status**: `[x]` Complete

---

## Overview

A `tree` reads `parentField`, a relationship from the bound table to itself; a record without a parent is a root. It opens `expanded` levels, keeps the ancestors of a filter match visible, follows the WAI tree pattern, and runs `navigate` or `openSheet` on selection.

---

## US-PAGES-DATA-COMPONENTS-DATA-TREE-TREE: Tree

**As a** developer whose records nest,
**I want to** draw the records of one table nested by a relationship to that same table, with counts, search and keyboard navigation,
**so that** folders, accounts or teams read as the hierarchy they are, and a reader can open, filter and select a branch.

### Configuration

```yaml
pages:
  - name: library
    path: /library
    components:
      - type: tree
        dataSource: { table: folders }
        parentField: parent
        labelField: name
        countField: document_count
        sortBy: { field: name }
        expanded: 1
        search: true
```

### Acceptance Criteria

| Spec ID                 | Criterion                                                                                                                                                                                                  | Status |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-DATA-TREE-001 | Nest the records of a table under their parents with the first level open                                                                                                                                  | ✅     |
| APP-PAGES-DATA-TREE-002 | Nest only the records a view keeps when bound to that view                                                                                                                                                 | ✅     |
| APP-PAGES-DATA-TREE-003 | Keep the ancestors of a match visible when the reader filters the tree                                                                                                                                     | ✅     |
| APP-PAGES-DATA-TREE-004 | Move with the arrow keys, open a branch with Right and keep one node in the tab order                                                                                                                      | ✅     |
| APP-PAGES-DATA-TREE-005 | Navigate to the selected record when selection is a navigate action                                                                                                                                        | ✅     |
| APP-PAGES-DATA-TREE-006 | Name the tree's parts as the file tree of shadcn/ui's sidebar block does: the tree, each item, its button, the chevron that turns open, the indented group of its children ruled on the left and its count | ✅     |
| APP-PAGES-DATA-TREE-007 | Paint the selected item and the item under the pointer on the accent surface, and no other                                                                                                                 | ✅     |

### On the shadcn/ui anatomy (`-006`, `-007`)

The tree is the file tree of shadcn/ui's sidebar blocks, drawn off a sidebar. `tree` on the `role="tree"` list; `tree-item` on each `role="treeitem"`; `tree-item-button` on the row a reader clicks, eight units high with its icon and label; a `collapsible` around a branch, whose chevron turns a quarter when the branch is open (`data-open` / `data-closed` on the collapsible); `tree-sub` on the `role="group"` of its children, indented and ruled on the left in the border colour; and the count in mono type, `tree-item-count` (`-006`). The selected item and the item under the pointer are painted on the accent surface in its foreground; the others are not (`-007`).

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/data/tree/fields.ts`
- **E2E Spec**: `specs/pages/data-components/data-tree/tree.spec.ts`

## Regression Tests

| Spec ID                          | Workflow                                                        | Status |
| -------------------------------- | --------------------------------------------------------------- | ------ |
| `APP-PAGES-DATA-TREE-REGRESSION` | A reader browses, filters and opens folders of a nested library | `[x]`  |

---

## Coverage Summary

| User Story                              | Title | Spec Count       | Status   |
| --------------------------------------- | ----- | ---------------- | -------- |
| US-PAGES-DATA-COMPONENTS-DATA-TREE-TREE | Tree  | 7 + 1 regression | Complete |
