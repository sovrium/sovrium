# Form Field Groups

> Breaking a long single-page form into labelled sections, and hiding a whole section behind a condition.

Use when the person asks: "split the application form into sections", "only show the relocation questions if they want to move", "put About you first".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
forms:
  - id: 1
    name: apply
    title: Apply for Senior Engineer
    submitTo: { storeSubmission: true }
    fieldGroups:
      - { label: About you, fields: [first_name, email] }
      - { label: Preferences, fields: [wants_relocation] }
      - label: Relocation
        fields: [relocation_country]
        visibleWhen: { field: wants_relocation, operator: eq, value: true } # hidden until it holds
    fields:
      - { kind: standalone, name: first_name, inputType: short-text, required: true }
      - { kind: standalone, name: email, inputType: email, required: true }
      - { kind: standalone, name: wants_relocation, inputType: checkbox }
      - { kind: standalone, name: relocation_country, inputType: short-text }
```

<!-- sovrium:options FormFieldGroupSchema -->

## Constraints

- Sections draw in array order, so grouping can reorder a form without touching `fields`. A field no group lists draws at the bottom, in source order.
- A hidden section drops its values: if its condition is false when the form is sent, its fields are left out of the table and the ledger, and their required rules do not apply. Never put a field you always need in a conditional group.
- Groups keep every field on one page; `steps` split fields across screens with navigation and per-step validation (**Multi-Step Forms**).
- On a multi-step or one-question form a group draws no heading; its `visibleWhen` still hides its fields within their step.

## Prove it live

Open `/forms/apply` and tick the relocation box: the Relocation section appears.
