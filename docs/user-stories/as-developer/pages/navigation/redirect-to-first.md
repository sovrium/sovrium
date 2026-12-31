# First-Object Redirect

> **Feature Area**: Pages - Navigation & Routing
> **Schema**: `src/domain/models/app/pages/page.ts` (`redirectToFirst`)
> **E2E Specs**: `specs/pages/navigation/`

---

## Overview

A collection path whose objects each have an obvious "open this" destination has nothing useful to put at the bare path. The navigation already lists the objects, so a picker there is a second copy of it.

`redirectToFirst` expresses that in config: the page resolves its list, fills `hrefTemplate`'s `{field}` placeholders from the **first** row, and answers **302**.

With no row there is no target, so the page **renders** and shows its own empty state. A redirect that fires anyway would either loop or land on a broken path.

---

## US-PAGES-NAVIGATION-REDIRECT-TO-FIRST: First-Object Redirect

**As a** developer,
**I want to** have a bare collection path answer with its first object,
**so that** opening a section lands on something usable instead of a picker duplicating the navigation — while an empty collection still renders its empty state.

### Configuration

```yaml
pages:
  - name: products-index
    path: /products
    redirectToFirst:
      hrefTemplate: /products/{name}
    components:
      - type: list
        props:
          id: product-list
        dataSource:
          system:
            endpoint: /api/tables/products/records
            rowsKey: records
        listDisplay:
          itemTemplate:
            title: $record.name
          emptyMessage: No products yet
  - name: product-detail
    path: /products/:name
    components:
      - type: text
        content: Product detail
```

`hrefTemplate` must be a path and must carry at least one `{field}` placeholder — a constant target needs no first row and therefore no `redirectToFirst`. The page must also declare a list source (a component `dataSource.system` / `dataSource.systemSource`, or a page-level `dataSource` in `mode: list`); without one the redirect could never fire, so it is refused at boot rather than left inert.

The redirect names a row in its `Location` header, so it lands only on a row the visitor may read: the first row the records API would list her. A row the table's row-level read rule hides from her is skipped, a table she may not read offers no row at all, and with no readable row left the page renders its own empty state.

### Acceptance Criteria

| Spec ID                             | Criterion                                                                       | Status |
| ----------------------------------- | ------------------------------------------------------------------------------- | ------ |
| APP-PAGES-FIRST-OBJECT-REDIRECT-001 | A bare collection path answers 302 with a Location built from the first row     | ✅     |
| APP-PAGES-FIRST-OBJECT-REDIRECT-002 | Following the bare path lands on the first object's page                        | ✅     |
| APP-PAGES-FIRST-OBJECT-REDIRECT-003 | An empty collection answers 200 and renders the page's own empty state          | [ ]    |
| APP-PAGES-FIRST-OBJECT-REDIRECT-004 | The redirect skips a row the table's row-level read rule hides from the visitor | ✅     |
| APP-PAGES-FIRST-OBJECT-REDIRECT-005 | A table the visitor may not read offers no first object, and the page renders   | ✅     |

### Implementation Notes

- `-003` alone would also pass on a page with no redirect; `-001` and `-002` are the discriminating pair.
- The "needs a list source" rule lives in `collectPageBindingViolations` rather than on the page schema — see the note there on why a `Schema.check` cannot sit on `PageSchema` without re-keying the published property universe.

### Implementation References

- **Schema**: `src/domain/models/app/pages/page.ts` → `redirectToFirst`
- **Validation**: `src/domain/models/app/pages/page-binding-validation.ts`
- **Example**: the operator console's `/tables` collection page declares it, in `src/admin/config/pages/data/tables.ts` (`redirectToFirst: { hrefTemplate: '/tables/{name}' }`).

---

## Regression Tests

| Spec ID                                        | Workflow                                                               | Status |
| ---------------------------------------------- | ---------------------------------------------------------------------- | ------ |
| `APP-PAGES-FIRST-OBJECT-REDIRECT-REGRESSION`   | A collection page redirects to its first object and renders when empty | `[ ]`  |
| `APP-PAGES-FIRST-OBJECT-REDIRECT-REGRESSION-2` | The redirect lands only on a row its visitor may read                  | `✅`   |

---

## Coverage Summary

| User Story                            | Title                 | Spec Count            | Status  |
| ------------------------------------- | --------------------- | --------------------- | ------- |
| US-PAGES-NAVIGATION-REDIRECT-TO-FIRST | First-Object Redirect | 5                     | Partial |
| **Total**                             |                       | **5 + 2 regressions** |         |
