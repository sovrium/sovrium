# Matrix Read From Tables

> **Feature Area**: Pages - Data Components
> **Schema**: `src/domain/models/app/pages/components/graph-tables-source.ts`
> **E2E Specs**: `specs/pages/data-components/data-matrix/tables-source.spec.ts`
> **Status**: `[x]` Complete

---

## Overview

A matrix takes the same `nodes` and `edges` lists as a graph; the link table`s `opsField` fills each cell.

---

## US-PAGES-DATA-COMPONENTS-DATA-MATRIX-TABLES-SOURCE: Matrix Read From Tables

**As a** developer whose grid lives in the app tables,
**I want to** cross the rows of one table with the rows of another and fill the cells from a link table,
**so that** a skills matrix or a permission grid needs no custom endpoint.

### Configuration

```yaml
pages:
  - name: skills
    path: /skills
    components:
      - type: matrix
        dataSource:
          nodes:
            - { table: people, view: staff, kind: person, labelField: name }
            - { table: skills, kind: skill, labelField: name }
          edges:
            - {
                table: assessments,
                fromField: person,
                toField: skill,
                kind: assessed,
                opsField: level,
              }
        rows: { kinds: [person] }
        columns: { kinds: [skill] }
```

### Acceptance Criteria

| Spec ID                     | Criterion                                                                                                                                                           | Status |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-MATRIX-TABLES-001 | Cross the rows of one table with the rows of another and fill cells from a link table                                                                               | ✅     |
| APP-PAGES-MATRIX-TABLES-002 | Draw only the rows a view keeps                                                                                                                                     | ✅     |
| APP-PAGES-MATRIX-TABLES-003 | List every filled cell in the accessible twin with both names and the value                                                                                         | ✅     |
| APP-PAGES-MATRIX-TABLES-004 | A multi-select `opsField` reads as a list in words, joined as the page's language joins a list ("Reads and Writes", "Reads et Writes"), in the cell and in the twin | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/graph-tables-source.ts`
- **E2E Spec**: `specs/pages/data-components/data-matrix/tables-source.spec.ts`

## Regression Tests

| Spec ID                              | Workflow                                                              | Status |
| ------------------------------------ | --------------------------------------------------------------------- | ------ |
| `APP-PAGES-MATRIX-TABLES-REGRESSION` | A workshop lead reads a skills matrix built from the app’s own tables | `[x]`  |

---

## Coverage Summary

| User Story                                         | Title                   | Spec Count       | Status   |
| -------------------------------------------------- | ----------------------- | ---------------- | -------- |
| US-PAGES-DATA-COMPONENTS-DATA-MATRIX-TABLES-SOURCE | Matrix Read From Tables | 4 + 1 regression | Complete |
