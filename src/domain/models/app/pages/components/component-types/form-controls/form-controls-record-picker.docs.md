# Record Picker

> `record-picker` searches another table and links the row found, by the column that names it, where no relationship column draws a picker for you.

Use when the person asks: "pick a company by typing its name", "only offer companies in Lyon", "let me create the company if it is missing", "link several contacts at once".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: companies
    fields:
      [{ id: 1, name: name, type: single-line-text }, { id: 2, name: city, type: single-line-text }]
pages:
  - name: company-picker
    path: /companies/pick
    components:
      - type: record-picker
        dataSource:
          table: companies
          displayField: name # searched and shown; without it, the picker searches by id
          filter: [{ field: city, operator: eq, value: Lyon }] # applied on the server
          pageSize: 20 # the default; at most 100
        allowCreate: true # absent for a reader who cannot insert
```

<!-- sovrium:options type:record-picker depth=3 -->

## Constraints

- Reach for it in a filter bar, a panel, or a step writing elsewhere. A form field bound to a `relationship` column already draws a picker: **The Form Component**.
- `multiple` links several records, shown as chips inside the search box and capped by `maxLinked`.
- `defaultValue` takes a record id, or a list of ids with `multiple`, and shows their names when the page loads.
- `readOnly` shows the link with no search box.
- `allowCreate` is off by default, and absent, never disabled, for a reader who cannot insert into the table.
- A `select` reading a table stops at 1000 options; the picker pages through any number: **Dropdowns and Their Options**.

## Prove it live

Open `/companies/pick` and type the start of a Lyon company's name: it is offered, and companies of other cities are not.
