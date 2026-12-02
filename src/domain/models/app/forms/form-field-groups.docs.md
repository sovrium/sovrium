# Form Field Groups

> Breaking a long single-page form into labelled sections, and hiding a whole section behind a condition.

`fieldGroups` puts a long single-page form's fields under headings. Each group is a `label` and the field names it holds.

```yaml
forms:
  - id: 1
    name: apply
    title: Apply for Senior Engineer
    submitTo: { table: candidates }
    fieldGroups:
      - label: About you
        fields: [first_name, last_name, email]
      - label: Your experience
        fields: [years_of_experience, github_url]
    fields:
      - { kind: table-field, column: first_name, required: true }
      - { kind: table-field, column: last_name, required: true }
      - { kind: table-field, column: email, required: true }
      - { kind: standalone, name: years_of_experience, inputType: number }
      - { kind: standalone, name: github_url, inputType: url }
```

## Group properties

<!-- sovrium:options FormFieldGroupSchema -->

Groups set the order: sections draw in array order, so grouping can reorder a form without touching `fields`. A field no group lists draws at the bottom, in source order.

## Conditional sections

`visibleWhen` hides a whole section until its condition holds.

```yaml
fieldGroups:
  - label: Preferences
    fields: [wants_relocation]
  - label: Relocation
    fields: [relocation_country, relocation_date]
    visibleWhen: { field: wants_relocation, operator: eq, value: true }
```

**A hidden section drops its values.** If the condition is false when the form is sent, its fields are left out of the table and the ledger, and their required rules do not apply. Never put a field you always need inside a conditional group.

## Groups or steps

| Reach for     | When                                                                         |
| ------------- | ---------------------------------------------------------------------------- |
| `fieldGroups` | Every field stays on one page and one scroll, and headings give it structure |
| `steps`       | Fields are split across screens with navigation and per-step validation      |

On a multi-step or one-question form, a group draws no heading. Its `visibleWhen` still hides its fields within their step.
