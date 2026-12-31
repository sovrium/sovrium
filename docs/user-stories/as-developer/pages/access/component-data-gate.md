# Component Data Gate

> **Feature Area**: Pages - Access Control
> **E2E Specs**: `specs/pages/access/component-data-gate.spec.ts`
> **Schema**: `src/domain/models/app/pages/components/visibility.ts` (`VisibilitySchema.data`), `src/domain/models/app/pages/components/visibility-data.ts` (`DataVisibilitySchema`)

---

## Overview

A page often has to show one thing or another depending on data that is not the record it is bound to: "Ask for a seat" while the settings row still has seats left and "Join (paid)" once it has none; a "Finish your profile" prompt until the reader has a profile row; a "Live now" banner while a session is scheduled today.

Every other gate reads a different world, and none reads another table:

| Predicate              | Reads                           |
| ---------------------- | ------------------------------- |
| `when` / `roles`       | authentication and role         |
| `condition`            | the session (`$user.*`)         |
| `capability`           | the caller's powers             |
| `declares` / `runtime` | the host app and the deployment |
| `record` / `item`      | the bound row, a repeat element |
| `query`                | the URL's own state             |
| **`data`**             | **the records of a table**      |

A one-row `list` whose template is the component, with `hideWhenEmpty`, is not a substitute: it draws a list landmark around a single button, and reads every field of the row to show none of them.

---

## US-PAGES-ACCESS-COMPONENT-DATA-GATE: Component data gate

**As a** developer,
**I want to** show a component only while a record of some table matches a filter, or only while none does,
**so that** a page can offer the right action for the current state of the app's data without wrapping a button in a one-row list.

### Configuration

```yaml
tables:
  - id: 1
    name: settings
    fields:
      - { id: 1, name: label, type: single-line-text }
      - { id: 2, name: seats_left, type: integer }
    permissions: { read: all }
pages:
  - name: home
    path: /
    components:
      - type: button
        content: Ask for a seat
        props: { href: /apply }
        visibility:
          data:
            table: settings
            filter: [{ field: seats_left, operator: gt, value: 0 }]
      - type: button
        content: Join (paid)
        props: { href: /pay }
        visibility:
          data:
            table: settings
            filter: [{ field: seats_left, operator: gt, value: 0 }]
            exists: false
```

`filter` is written as a `dataSource.filter`, conditions joined with AND. Its values may name the reader (`$currentUser.id`), a segment of the page's path (`$param.<name>`) or a relative date (`$today`, `$today-7d`, `$now`, `$now+15m`), each resolved for the request. Without `filter`, every record the reader may read counts. `exists` defaults to `true`.

### The question is asked as the reader

Whether a matching record exists is information about the table. So the gate's answer is the answer the reader would get by listing that table with that filter herself: her table permission, her row rules and her field permissions all apply. A record she may not read is never counted, so no gate can tell her that a hidden record exists.

### It fails closed, in both polarities

When the reader may not ask the question at all (the table is closed to her, the filter names a field she may not read, a `$currentUser` value is asked of a visitor), or when the read fails, the component is left out whether `exists` is `true` or `false`. Drawing the `exists: false` half there would turn "you may not know" into "no record matches", and the two must never be told apart from the page. The page itself still answers `200`: a gate decides whether a component is drawn, never whether the page is.

### Excluded, not hidden, and at any depth

Like every gate beside it, an unmet gate removes the component and its subtree from the HTML. It is never a CSS hide: a hidden "Ask for a seat" button would still be in the source, with its link. It applies to a component wherever it sits, inside a container as well as at the top of the page.

### Refused at boot

A gate on a table the app does not declare, or a filter naming a field that table lacks, matches nothing forever while the `exists: false` half always shows, and nothing on the page says so. Both are refused when the config loads, naming the table or the field.

A filter value naming `$record.*` is refused for the same reason. The gate is asked once per request, not once per row, so nothing gives the token a value: in a list's row template it matches no record and the `exists: false` half shows on every row. The message names the token.

### Acceptance Criteria

| Spec ID                 | Criterion                                                                                                          | Status |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-PAGES-DATA-GATE-001 | A component renders while a record matches the filter, and is left out of the HTML once none does                  | ✅     |
| APP-PAGES-DATA-GATE-002 | With `exists: false` a component renders while no record matches, and is left out once one does                    | ✅     |
| APP-PAGES-DATA-GATE-003 | A signed-in reader sees the answer move after a write between two of her page loads                                | ✅     |
| APP-PAGES-DATA-GATE-004 | A filter naming the reader is answered for each reader, and a visitor gets the page without the gated component    | ✅     |
| APP-PAGES-DATA-GATE-005 | A filter naming a relative date is answered against the day of the request                                         | ✅     |
| APP-PAGES-DATA-GATE-006 | A gate on a table the reader may not read leaves the component out in both polarities, and the page answers 200    | ✅     |
| APP-PAGES-DATA-GATE-007 | Only records the reader's row rules let her read are counted, so a reader never learns another person's row exists | ✅     |
| APP-PAGES-DATA-GATE-008 | A filter on a field the reader may not read leaves the component out in both polarities                            | ✅     |
| APP-PAGES-DATA-GATE-009 | A gate on an undeclared table, or a filter on a field the table lacks, is refused at boot, naming it               | ✅     |
| APP-PAGES-DATA-GATE-010 | A gate filter comparing to a `$record` value is refused at boot, naming the token                                  | ✅     |

### Implementation Notes

- **The gate is not judged when a page button is pressed.** It decides whether the button is drawn; the action it starts is guarded by the table's own permissions.
- **`-001` and `-002` read the served bytes, not the box.** A CSS hide passes every visibility assertion, so each criterion checks the HTML for the button's label and its link.
- **`-003` holds the read-set cache to its contract.** A signed-in reader's page reads may be kept and served again; the answer must still move after a write to the gate's table. The criterion states the outcome, never the transport.
- **`-006`, `-007` and `-008` are guarantees, not exploits.** Each asserts both polarities for the reader who may not know, against an administrator's copy of the same page as the control: without it, an absent component proves nothing.
- **Cost.** One gate is one read of at most one row. Two gates with the same table and filter, as in the configuration above, are one question. A page read is never added for a component the other gates already excluded.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/visibility.ts` → `data`; `src/domain/models/app/pages/components/visibility-data.ts` → `DataVisibilitySchema`
- **Filter values**: `src/domain/models/app/pages/components/data-source.ts` → `DataFilterSchema`; `src/domain/models/app/pages/components/relative-date-filter.ts`
- **Recursive gates to sit beside**: `src/presentation/render/resolve/visibility-filter.ts`
- **Decision**: `docs/user-stories/decisions.md` → DEC-1698
- **E2E Spec**: `specs/pages/access/component-data-gate.spec.ts`

### Regression Test

| Spec ID                          | Workflow                                                                              | Status |
| -------------------------------- | ------------------------------------------------------------------------------------- | ------ |
| `APP-PAGES-DATA-GATE-REGRESSION` | One page offers the seat request or the paid alternative as seats run out, per reader | `[ ]`  |

---

## Coverage Summary

| User Story                          | Title               | Spec Count | Status   |
| ----------------------------------- | ------------------- | ---------- | -------- |
| US-PAGES-ACCESS-COMPONENT-DATA-GATE | Component data gate | 11         | Complete |
| **Total**                           |                     | **11**     |          |
