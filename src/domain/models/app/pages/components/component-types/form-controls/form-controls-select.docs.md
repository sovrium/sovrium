# Dropdowns and Their Options

> `select` is a styled dropdown whose options are written in the config or read from a table, a read endpoint or a choice field, with the visitor's own permissions.

Use when the person asks: "a dropdown of our categories", "add an All categories choice at the top", "list the roles in a filter", "the status filter should offer every status".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: categories
    fields:
      [
        { id: 1, name: name, type: single-line-text },
        { id: 2, name: slug, type: single-line-text },
        { id: 3, name: archived, type: checkbox },
      ]
  - name: tickets
    fields: [{ id: 1, name: status, type: single-select, options: [Open, Closed] }]
pages:
  - name: tickets
    path: /tickets
    components:
      - type: select
        props: { id: category-filter, label: Category }
        emptyOption: { label: All categories } # first option, submits '' and is selected by default
        dataSource:
          table: categories
          displayField: name # required
          valueField: slug # default id
          sort: [{ field: name, direction: asc }]
          filter: [{ field: archived, operator: eq, value: false }] # $currentUser.* works here
          limit: 50 # default 100, at most 1000
      - type: select
        props: { id: role-filter, label: Role }
        dataSource:
          { system: { endpoint: /api/admin/roles, rowsKey: roles }, labelKey: name, valueKey: name }
      - type: select
        props: { id: status-facet, label: Status }
        optionsFrom: { table: tickets, field: status } # a status, single- or multi-select field
```

<!-- sovrium:options type:select depth=3 -->

## Constraints on options

- An option is `{ label, value, disabled, icon, group }`; options sharing a `group` are listed under its label.
- `props.label`, `props.placeholder` and `props.aria-label` take a `$t:` key, read in the page language.
- Once a value is chosen it shows a clear control, unless its field is required.
- Over more than 1000 rows, use `record-picker`, which searches as you type: **Record Picker**.
- `valueLabels` renames the codes an endpoint returns. `optionsFrom.table: $param.table` follows the table the address names.
- For type-ahead use `combobox`, for the browser's own control `native-select`: **Type-Ahead and Native Dropdowns**.
- Reference: shadcn/ui Select.

## Constraints on refusals

- `options`, `dataSource` and `optionsFrom`: declare one. `table` and `system` in one binding are refused.
- Refused at startup: an `optionsFrom` table or field that does not exist, or a field that is not a choice type.
- Refused: `emptyOption` with `multiple: true`, or beside an option that already submits `''`.
- Refused: `searchable`, `searchPlaceholder` and `allowCustomValue`, with a message naming `combobox`; `native`, with one naming `native-select`.
- A visitor who may not read the table gets an empty list. A field with a read rule hides its options from those it excludes.

## Prove it live

Open `/tickets`: Category lists "All categories" first, then only unarchived categories by name, and Status offers Open and Closed.
