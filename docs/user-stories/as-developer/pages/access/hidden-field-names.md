# Hidden Field Names

> **Feature Area**: Pages - Access Control
> **E2E Specs**: `specs/pages/access/hidden-field-names.spec.ts`
> **Schema**: `src/domain/models/app/tables/permissions.ts` (field `read` rules), `src/domain/models/app/pages/components/` (every record component)

---

## Overview

A field read rule hides the whole field from a reader who may not read it: its value in the records API, and its name, its label and its options on every page.

The rule holds for every component type, and it is checked on the page as served. One page per component type is served to a reader who may not read four fields of the table, and the whole served page — its HTML and every `data-island-props` JSON inside it — is searched for every string that identifies those fields: their names, their labels, their option values, and the values stored in them. The admin's copy of the same page is the control: it carries the strings the component is configured with, so their absence from the member's copy means something.

---

## US-PAGES-ACCESS-HIDDEN-FIELD-NAMES: Hidden Field Names

**As a** developer,
**I want to** know that no page names a field its reader may not read, whichever component draws it,
**so that** a field read rule hides the field itself — its name, its label and its options — and not only its values.

### Configuration

```yaml
tables:
  - name: cases
    fields:
      - { name: title, type: single-line-text }
      - name: quarantine_flag
        label: Isotope quarantine marker
        type: single-select
        options: [Vermilion lockdown, Cobalt watchlist]
    permissions:
      read: [admin, member]
      fields:
        - { field: quarantine_flag, read: [admin], write: [admin] }
pages:
  - name: board
    path: /cases
    components:
      - type: kanban
        dataSource: { table: cases }
        kanbanGroupBy: { field: status }
        colorField: quarantine_flag
```

A member opening `/cases` is served a page in which neither `quarantine_flag`, `Isotope quarantine marker`, `Vermilion lockdown` nor `Cobalt watchlist` appears anywhere.

### Acceptance Criteria

| Spec ID                    | Criterion                                                                                                                                                                                                                                                                                                                                | Status |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-HIDDEN-NAMES-001 | A grid page, with its row-expand panel and a form placed with `formRef`, names no field its reader may not read — not in the row colour, the panel or the form's controls                                                                                                                                                                | ✅     |
| APP-PAGES-HIDDEN-NAMES-002 | A board page names no field its reader may not read — not in its card template                                                                                                                                                                                                                                                           | ✅     |
| APP-PAGES-HIDDEN-NAMES-003 | A calendar page names no field its reader may not read — not in its event path                                                                                                                                                                                                                                                           | ✅     |
| APP-PAGES-HIDDEN-NAMES-004 | A timeline page names no field its reader may not read                                                                                                                                                                                                                                                                                   | ✅     |
| APP-PAGES-HIDDEN-NAMES-005 | A chart page names no field its reader may not read                                                                                                                                                                                                                                                                                      | ✅     |
| APP-PAGES-HIDDEN-NAMES-006 | A gallery page names no field its reader may not read — not in its card template                                                                                                                                                                                                                                                         | ✅     |
| APP-PAGES-HIDDEN-NAMES-007 | A server-drawn list page names no field its reader may not read                                                                                                                                                                                                                                                                          | ✅     |
| APP-PAGES-HIDDEN-NAMES-008 | A KPI page names no field its reader may not read — not the field it aggregates                                                                                                                                                                                                                                                          | ✅     |
| APP-PAGES-HIDDEN-NAMES-009 | A search page names no field its reader may not read — not in its search fields or its item template                                                                                                                                                                                                                                     | ✅     |
| APP-PAGES-HIDDEN-NAMES-010 | A page whose sidebar lists records names no field its reader may not read                                                                                                                                                                                                                                                                | ✅     |
| APP-PAGES-HIDDEN-NAMES-011 | A page with a record drawer open names no field its reader may not read                                                                                                                                                                                                                                                                  | ✅     |
| APP-PAGES-HIDDEN-NAMES-012 | A page with a drawer listing related records names no field its reader may not read — not in the related section's columns                                                                                                                                                                                                               | ✅     |
| APP-PAGES-HIDDEN-NAMES-013 | A form placed with `formRef` offering relationship choices names no field its reader may not read — not a field it lists, with its label and options                                                                                                                                                                                     | ✅     |
| APP-PAGES-HIDDEN-NAMES-014 | A board card drops every part of its template naming a field its reader may not read — a `$record.*` child and a `navigate` path alike — as a list row template does: the card prints what she may read, and the page names neither that field nor its label                                                                             | ✅     |
| APP-PAGES-HIDDEN-NAMES-015 | A public page names no field a signed-out visitor may not read — not in a grid's row colour, a card template, a search list or a KPI — whichever component draws it                                                                                                                                                                      | ✅     |
| APP-PAGES-HIDDEN-NAMES-016 | A search list names no field its reader may not read on its own table, though another table of the app declares a readable field of the same name                                                                                                                                                                                        | ✅     |
| APP-PAGES-HIDDEN-NAMES-017 | A page drawing a table that only signed-in members read names none of its fields, field types or views to a visitor who is not signed in; the table's definition, view list and permission map answer her as its records do; and a public drawer lists no related section from a table she may not read once its inheritance is resolved | ✅     |
| APP-PAGES-HIDDEN-NAMES-018 | A sign-in form keeps its email and password inputs once its scripts run, and signs its reader in, though a table on the same page hides a field named `email` from her: its inputs are credentials, not the columns of any table                                                                                                         | ✅     |
| APP-PAGES-HIDDEN-NAMES-019 | A sign-up form bound to a table still names no field of that table its visitor may not read — neither in the form the server draws nor in its island props — while it keeps the inputs she may fill                                                                                                                                      | ✅     |
| APP-PAGES-HIDDEN-NAMES-020 | A social sign-in keeps the provider it signs in with, and its button can be pressed, though a table on the same page hides a field named `provider`                                                                                                                                                                                      | ✅     |
| APP-PAGES-HIDDEN-NAMES-021 | A record's own page names no table behind a total its reader is not shown, and does not give that total: a table she may not read, a total closed to her on a table she reads, or a total adding up a field closed to her; it does name the table behind a total she is shown                                                            | ✅     |
| APP-PAGES-HIDDEN-NAMES-022 | A text that names a field through a link prints nothing in its place, for every reader, and the page does not name that field; a lookup of the table prints its value; `sovrium validate` warns the author with the page, the reference and the lookup to declare (SQLite and PostgreSQL)                                                | ✅     |
| APP-PAGES-HIDDEN-NAMES-023 | A grid on a view its reader may not open is drawn empty, and the page names neither the view nor the field it groups by (SQLite and PostgreSQL)                                                                                                                                                                                          | ✅     |

### Implementation Notes

- **Where the rule applies.** Every key of a component that can name a field is narrowed to the fields its reader may read: a grid's row colour, a card template, an event path, search fields and item templates, a KPI's aggregate, a related section's columns, and a form's controls with their labels and options.
- **A line that names a hidden field is dropped whole**, on a board card as in a list row template: no label is left beside an empty value.
- **Each component is judged against its own table.** A field name shared with another table is hidden or shown by the rules of the table the component reads.
- **Sign-in, social sign-in and SSO forms not bound to a table are exempt**: their inputs are credentials, not columns. A sign-up form bound to a table (`dataSource.table`) follows the table's rules. Decision: DEC-460.
- **A record's own page (`-021`)** says which tables its record is read from, so that it follows a change to them. It names a table only to a reader who is shown a value computed from it. The admin's copy, which names all of them, is the control.
- **What the search does not see.** The served page only. Rows an island fetches after it mounts come from the records API, which already omits a hidden field; a relationship field's choices are among them.

### Implementation References

- **Per-component narrowing**: `src/presentation/render/props/record-view-for-reader.ts` (board, calendar, timeline, chart)
- **Row-template filter**: `src/presentation/render/resolve/field-permission-filter.ts` (`applyFieldLevelPermissions`, the list's rule)
- **Decision**: `docs/user-stories/decisions.md` → DEC-256 (points 79 to 85)
- **E2E Spec**: `specs/pages/access/hidden-field-names.spec.ts`

### Regression Tests

| Spec ID                               | Workflow                                                                                                     | Status |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------ | ------ |
| `APP-PAGES-HIDDEN-NAMES-REGRESSION`   | A member reads a timeline, chart, list, sidebar and drawer page, none naming a field she may not read        | ✅     |
| `APP-PAGES-HIDDEN-NAMES-REGRESSION-2` | A member reads a grid, board, calendar, gallery, KPI, search, related-records and form page, none naming one | ✅     |
| `APP-PAGES-HIDDEN-NAMES-REGRESSION-3` | A member reads deal cards that name no field she may not read                                                | ✅     |
| `APP-PAGES-HIDDEN-NAMES-REGRESSION-4` | A signed-out visitor reads a public events page that names no staff-only field                               | ✅     |
| `APP-PAGES-HIDDEN-NAMES-REGRESSION-5` | A member reads a case search that names no admin-only field, though projects share the names                 | ✅     |
| `APP-PAGES-HIDDEN-NAMES-REGRESSION-6` | A signed-out visitor reads a locker page and a crew drawer that name nothing of a signed-in-only table       | ✅     |
| `APP-PAGES-HIDDEN-NAMES-REGRESSION-7` | A visitor signs in beside contacts hiding their email; a bound sign-up form still hides its admin-only field | ✅     |
