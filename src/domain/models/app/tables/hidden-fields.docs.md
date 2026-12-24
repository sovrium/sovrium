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
- A page's own `access` never widens this: a public page over a table with `read: authenticated` shows a visitor no records.
- A field declared under an engine column's name (`created_by`) follows its own `read` rule everywhere; an undeclared engine column stays readable.
- In `GET /api/tables/<table>/permissions`, each readable field reports `{ read: true, write: … }`, and the table flags never claim an operation the API would refuse.
- A kanban grouped on an unreadable field offers no drag.

## Prove it live

Signed in as a `member`, `GET /api/tables` leaves out `payslips` and `GET /api/tables/payslips/records` answers `404`.
