# Hidden Fields and Records

> When a field rule hides a whole record or table, and how pages keep a hidden field's name, label and value off the page.

Use when the person asks: "a member sees an empty table", "the record shows 404 for some people", "a column disappeared for viewers", "make sure the salary never shows on the page".

## Operation

No operation of its own: the field rules come from `set_access` with a `field` (**Field Permissions**).

## Config

```yaml
tables:
  - name: payslips
    fields: [{ id: 1, name: amount, type: currency, currency: EUR }]
    permissions:
      read: authenticated
      fields:
        - { field: amount, read: [admin] } # a member reads no field: the table answers 404
```

## Constraints on records and tables

- Where `fields` entries, `auth.scopeTables` or a write-only field decide what she reads, a record with no field she may read is hidden: left out of lists, totals and figures, `404` by id.
- A role that may read no field of a table gets `404` on the whole table: list, records, aggregate, export, definition, views and `GET /api/tables/<table>/permissions`. `GET /api/tables` leaves it out, and grids bound to it are not drawn.
- A table whose every field is computed through a link to a table she may not read counts as one with no readable field.
- On a table in `auth.scopeTables`, a record an assignment names is read with every field her role or the assignment's role may read.
- `GET /api/favorites` and `GET /api/recent` list only records her list of their table admits. Keeping one on a table she may not list answers `404`.

## Constraints on pages

- A field she may not read is never rendered: not in a `$record.*` value, a form prefill, a column, a colour, a card line or a search field. Its name, label and options never reach the page.
- A component left with nothing to show is dropped. A record page for a row she may not read answers `404`.
- A total, a filter (a bar's condition, a select or a toggle publishing one), a line of a description list and a part shown under a condition go with the field they stand on. A grid keeps its rows and its other totals, a tab counting under such a condition its label.
- A card, a searched list's row or a drawer keeps a part shown under a condition on a field a role she has on one record opens. A card and such a row draw it on the records that carry the field for her; a drawer draws it on every record.
- A text printing such a field is filled in a card and a drawer, on those records. A list's row leaves it out on the table, and fills it through a view that serves the field.
- Over a component reading a view, a filter written in `fields` is offered on the fields that view lists, unless another component of its channel serves the field. `fieldsFrom` offers the fields of its table she may read, and an admin gets every filter as written: name there only fields the view lists.
- A grid, a gallery, or a list without `children` whose own `filter` reads a field she may not read is left out. A list with `children` applies the filter.
- A step (a button, a confirmation, a row or bulk action, a menu item) that writes a field she may neither read nor write is not drawn. One that writes a field she may write is drawn, read or not.
- A create, an update or a delete is offered to whoever a role on one record grants it, on a page and in a drawer. A `viewer` account keeps to its own role. A form placed by `formRef` goes by her account's role.
- A page's own `access` never widens this: a public page over a table with `read: authenticated` shows a visitor no records.
- A field declared under an engine column's name (`created_by`) follows its own `read` rule everywhere; an undeclared engine column stays readable.
- In `GET /api/tables/<table>/permissions`, each readable field reports `{ read: true, write: … }`, and the table flags never claim an operation the API would refuse.
- A kanban grouped on an unreadable field offers no drag.

## Prove it live

Signed in as a `member`, `GET /api/tables` leaves out `payslips` and `GET /api/tables/payslips/records` answers `404`.
