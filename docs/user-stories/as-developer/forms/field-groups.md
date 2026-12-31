# Form Field Groups

> **Feature Area**: Forms — Single-page field organization
> **Schema**: `src/domain/models/app/forms/field-groups.ts`

## US-FORMS-FIELD-GROUPS: Section Dividers in Single-Page Forms

**As a** developer,
**I want to** group fields under labeled section dividers on single-page forms, with optional per-group visibility rules,
**so that** long forms (job applications, intake forms, multi-section surveys) are scannable and visually structured without the navigation overhead of a multi-step wizard, and so that whole sections can collapse based on earlier answers.

### Overview

Field groups split a single-page form's `fields[]` into labeled sections. They are render-time visual dividers only — the form remains a single page with one submit button, all fields are validated together on submit, and the wire payload is identical whether or not groups are configured. This makes groups a pure "shape what the user sees" tool, separate from the navigation contract of [multi-step.md](./multi-step.md) (which forces page boundaries and per-step validation). Tally and Jotform conflate "page break" and "section divider" into one primitive; Sovrium's split keeps each tool single-purpose, matching the configuration-over-coding principle.

Each group accepts an optional `visibleWhen` rule. When the rule evaluates false at render time, the entire group (label + every field listed under it) is hidden. The rule shape is identical to `FormStepSchema.visibleWhen` and `fields[].visibleWhen` — same `field` / `operator` / `value` triplet, same operator vocabulary (`eq`, `neq`, `contains`, `empty`, `notEmpty`). Authors learn the condition language once and reuse it across step-level, group-level, and field-level visibility.

### Configuration

```yaml
forms:
  - id: 2
    name: candidate
    title: Apply for Senior Engineer
    submitTo: { table: candidates }
    layout: single-page
    fields:
      - { kind: table-field, column: first_name, required: true }
      - { kind: table-field, column: last_name, required: true }
      - { kind: table-field, column: email, required: true }
      - { kind: standalone, name: years_of_experience, inputType: number, required: true }
      - { kind: standalone, name: github_url, inputType: url }
      - { kind: standalone, name: cover_letter, inputType: long-text }
      - { kind: standalone, name: relocation_country, inputType: single-line-text }
      - {
          kind: standalone,
          name: visa_status,
          inputType: select,
          options: [Citizen, Resident, Need sponsorship],
        }
    fieldGroups:
      - label: About you
        fields: [first_name, last_name, email]
      - label: Your experience
        fields: [years_of_experience, github_url]
      - label: Why us
        fields: [cover_letter]
      - label: Relocation
        fields: [relocation_country, visa_status]
        visibleWhen:
          field: years_of_experience
          operator: eq
          value: 'Senior'
```

### Acceptance Criteria

| Spec ID                             | Criterion                                                                                                                                                                                                                                                                                               | Status |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-FORMS-134                       | `fieldGroups[]` is optional; when omitted, all fields render in source order with no section dividers                                                                                                                                                                                                   | ✅     |
| APP-FORMS-135                       | When present, `fieldGroups[]` must contain at least one group; `fieldGroups[i].label` must be a non-empty string and `fieldGroups[i].fields[]` must contain at least one field name (schema-enforced)                                                                                                   | ✅     |
| APP-FORMS-136                       | Each group accepts an optional `visibleWhen` rule. Groups without `visibleWhen` always render. Groups with `visibleWhen` render only when the rule evaluates true at render time                                                                                                                        | ✅     |
| APP-FORMS-137                       | A group's `visibleWhen.field` must be a non-empty string and `visibleWhen.operator` must be one of `eq`, `neq`, `contains`, `empty`, `notEmpty`; an unknown operator fails schema validation                                                                                                            | ✅     |
| APP-FORMS-138                       | When a group's `visibleWhen` rule evaluates false, the group's label is hidden AND every field listed in that group's `fields[]` is hidden; hidden fields are excluded from required-field validation                                                                                                   | ✅     |
| APP-FORMS-139                       | When `fieldGroups[]` is set, the renderer emits a section header containing each group's `label` immediately above that group's fields in `fieldGroups[]` array order. Field names listed in `fieldGroups[i].fields[]` that do NOT exist in the form's top-level `fields[]` render as no-ops (no error) | ✅     |
| APP-FORMS-286                       | A field group draws its optional `description` under its label and above its fields, as a page form section does                                                                                                                                                                                        | ✅     |
| APP-FORMS-612                       | A group whose `visibleWhen` is false is hidden, its heading, its guidance and its questions, until its condition holds; it appears as soon as the condition holds and hides again when it stops, and a form sent with the group hidden is not held back by the group's required questions               | ✅     |
| APP-FORMS-613                       | Without JavaScript, a group whose `visibleWhen` is false against the values the form is drawn with is hidden on first render, and the form is sent without its questions                                                                                                                                | ✅     |
| APP-FORMS-614                       | On a multi-step form, a group draws no heading, but its `visibleWhen` still hides its questions in their step until the condition holds and shows them as soon as it does                                                                                                                               | ✅     |
| APP-FORMS-FIELD-GROUPS-REGRESSION-2 | A candidate reads the guidance a group gives before its fields                                                                                                                                                                                                                                          | ✅     |

### Validation Errors (illustrative messages)

- (schema-level) `forms[<n>] "<form>": fieldGroups[<i>].label must be at least 1 character`
- (schema-level) `forms[<n>] "<form>": fieldGroups[<i>].fields must contain at least 1 item`
- (schema-level) `forms[<n>] "<form>": fieldGroups[<i>].visibleWhen.operator must be one of "eq" | "neq" | "contains" | "empty" | "notEmpty"`

### Implementation References

- **Schema**: `src/domain/models/app/forms/field-groups.ts` — `FormFieldGroupSchema` with `label`, `fields[]`, optional `visibleWhen`
- **Shared primitive**: `src/domain/models/app/forms/visible-when.ts` — `VisibleWhenSchema` reused across step-level, group-level, and field-level visibility
- **E2E spec**: `specs/forms/field-groups.spec.ts`
- **Related**: [multi-step.md](./multi-step.md) — sibling layout that owns page-boundary semantics; per-step `visibleWhen` uses the same `VisibleWhenSchema`
- **Related**: [conditional-logic.md](./conditional-logic.md) — per-field `visibleWhen` / `requiredWhen` rules using the same condition language
- **Related**: [embedded-in-pages.md](./embedded-in-pages.md) AC `APP-FORMS-082` — `formRef` and `fieldGroups[]` on the same component are mutually exclusive
