# Form Sections

> **Feature Area**: Pages - Data Components (Form)
> **Schema**: `src/domain/models/app/pages/components/component-types/data/form/sections.ts` → `FormSectionSchema`, `FormSectionsSchema`
> **E2E Specs**: `specs/pages/data-components/data-form/form-sections.spec.ts`

## US-PAGES-DATA-COMPONENTS-DATA-FORM-FORM-SECTIONS: Form Sections

**As a** developer,
**I want to** group the fields of a page edit form under titled sections,
**so that** an operator editing a long record finds the field they came for without the form gaining any logic.

**Status**: `[x]` Complete (edit form drawn in titled groups; both load-time refusals in place)

### Configuration

```yaml
pages:
  - name: edit-client
    path: /clients/:id/edit
    components:
      - type: form
        dataSource: { table: clients, mode: single, param: id }
        action: { type: crud, operation: update, table: clients }
        sections:
          - title: Identity
            fields: [company_name, siret]
          - title: Billing
            description: Where invoices are sent.
            fields: [billing_email, billing_address]
```

### Rules

- `sections` is layout only: a `title`, an optional one-line `description`, and the `fields` drawn under it, in order. No condition, no step, no collapsing; every field is shown and submitted whichever section it sits in.
- Each name is a field the form draws: an entry of the form's `fields[]` when it declares them, otherwise a column of the bound table.
- A field listed in no section is drawn after the last section, in the form's own order.
- A name the form does not draw, or a field listed in two sections, is refused when the config loads.
- Conditional fields and multi-step layouts stay on a top-level `forms[]` entry, which groups its fields with `forms[].fieldGroups` and is placed on a page with `formRef`. `sections` is not added to `forms[]`.

### Acceptance Criteria

| Spec ID                            | Criterion                                                                                                         | Status |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-FORM-SECTIONS-001        | Each section is drawn as a group named by its title, in the declared order, with its description and its fields   | ✅     |
| APP-PAGES-FORM-SECTIONS-002        | A field listed in no section is drawn after the last section, outside every group                                 | ✅     |
| APP-PAGES-FORM-SECTIONS-003        | One submit saves the fields of every section and of no section                                                    | ✅     |
| APP-PAGES-FORM-SECTIONS-004        | An app whose section names a field the form does not draw is refused at startup, naming the section and the field | ✅     |
| APP-PAGES-FORM-SECTIONS-005        | An app that lists one field in two sections is refused at startup, naming the field                               | ✅     |
| APP-PAGES-FORM-SECTIONS-REGRESSION | An operator edits a client through a form grouped into titled sections                                            | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/data/form/sections.ts` -> `FormSectionSchema`, `FormSectionsSchema`
- **Manual**: `src/domain/models/app/pages/components/component-types/data/form/form.docs.md` -> "Grouping fields into sections"
- **Load-time checks**: `src/domain/models/app/pages/components/component-types/data/form/sections-validation.ts` -> `validateAllFormSections`
- **Grouping**: `src/domain/models/app/pages/components/component-types/data/form/sections-service.ts` -> `groupFieldsIntoSections`
- **Rendering**: `src/presentation/render/elements/crud-form/crud-form-sections.tsx` (server) and `src/presentation/islands/parts/crud-form/layout.tsx` (island)
