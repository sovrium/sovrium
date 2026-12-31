# Related Records and Stepping in a Record Sheet

> List the rows of another table that point at the open record, and step to the previous or next record of the table it came from.

Use when the person asks: "show the company's contacts in its panel", "add a New contact button under the company", "add Previous and Next to the panel", "link to the record's full page".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: companies
    fields: [{ id: 1, name: name, type: single-line-text }]
  - name: contacts
    fields:
      - { id: 1, name: name, type: single-line-text }
      - { id: 2, name: role, type: single-line-text }
      - { id: 3, name: company, type: relationship, relatedTable: companies }
pages:
  - name: companies
    path: /companies
    components:
      - type: table
        dataSource: { table: companies }
        onRowClick: { action: openSheet, component: company-detail }
      - type: sheet
        id: company-detail
        dataSource: { table: companies }
        navigation: { siblings: true, fullPage: '/companies/$record.id' }
        related:
          - label: Contacts
            table: contacts
            field: company # the relationship column on contacts that points at companies
            columns: [{ field: name, label: Name }, { field: role, label: Role }]
            sort: [{ field: name, direction: asc }]
            limit: 10
            emptyMessage: No contact for this company yet.
```

## Constraints on `related`

- Each entry is its own section below the fields, read-only, with a create button for readers allowed to create. A row's `onRowClick` can open another sheet bound to `table`.
- Refused at startup, naming the entry (`related[0].field`): a `field` that is not a `relationship` column of `table` pointing at the sheet's own table.
- Refused too: a missing `table`, a `columns` or `sort` field it lacks, an `openSheet` target that is not a sheet bound to `table`, and `related` on a sheet not bound to a table.
- Related lists go one level deep. Open a related row to reach its own.

## Constraints on moving between records

- `navigation.siblings: true` adds Previous and Next, with the record's place ("2 of 3"), to a sheet opened from a table row. They follow the table's order, filter and paging.
- `navigation.fullPage` adds a link to the record's own page.
- A row someone else filters out or deletes leaves the list. If the open record leaves the table, the sheet stays on it without a place, and Previous and Next lead to the rows around where it stood; a deleted record says it could not be found.
- A sheet opened from a link steps through the first table on the page that shows its record.

## Prove it live

Open `/companies` and click a company: its contacts are listed by name, and the header reads "1 of N" with Previous and Next.
