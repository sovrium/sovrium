# Term-and-Detail Lists

> The `description-list` component pairs a term with its detail, and `record-field` draws one field of a bound record as its type.

Use when the person asks: "show the client's details as label and value", "show every field of the record on its page", "show the budget as an amount", "show when it was last updated".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: projects
    fields:
      - { id: 1, name: name, type: single-line-text }
      - { id: 2, name: owner, type: single-line-text }
      - { id: 3, name: budget, type: currency, currency: EUR }
pages:
  - name: project
    path: /projects/:id
    dataSource: { table: projects }
    components:
      - type: description-list
        layout: rows # the term left; stacked puts it above
        items:
          - { term: Plan, detail: Team, action: { label: Change, href: /billing } }
          - { term: Owner, field: owner } # drawn by the field's type
          - { fieldsFrom: table } # every field the reader may read, in order
      - { type: record-field, props: { field: budget } }
      - { type: record-field, props: { field: updatedAt }, format: relative-time }
```

<!-- sovrium:options type:description-list -->

<!-- sovrium:options type:record-field depth=3 -->

## Constraints on `description-list`

- Pairs are announced together by screen readers.
- An empty detail keeps its row, as a dash.
- `detail: ''` beside an `action` draws the link alone: the link is the detail.
- `format` takes the grid column formats, such as `{ term: Last run, detail: '$record.finished_at', format: day-relative-time }`.
- A select field draws one chip per choice, by its option's label in the page language.
- A write-only field reads Set or Not set.
- With a page bound to `$param.table`, one page shows a record of any table; head it with `$record._title`.
- Refused when the config loads: `fieldsFrom` with no record bound, or used twice in one list.

## Constraints on `record-field`

- One field of the bound record, drawn as its type: a currency as an amount, a link as the linked record's name, a status as its chip.
- `createdAt` and `updatedAt` work too, with a date `format`.
- A rich-text field takes classes by part (`heading2`, `paragraph`, `link`…), as markdown does.
- A `button` field draws its button, under its `visibleWhen` and read permission.

## Prove it live

Open `/projects/1`: Owner shows its value, every other field follows in order, and the budget reads as an amount in euros.
