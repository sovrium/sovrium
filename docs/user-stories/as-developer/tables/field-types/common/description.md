# Description Field Property

> **Feature Area**: Tables - Field Types - Common Properties
> **Schema**: `src/domain/models/app/tables/`

---

## US-TABLES-FIELD-TYPES-COMMON-DESCRIPTION: Description Field Property

**As a** developer,
**I want to** attach author-written guidance to a field,
**so that** the person filling it in knows what is expected without me building a
custom form.

`placeholder` sits INSIDE the empty input and disappears the moment the user
types, which is precisely when the guidance is needed. A field's `description`
persists beside the control, and is associated with it via `aria-describedby` so
a screen reader announces it WITH the field.

**Resolution order**: a surface-level override (`fields[].description`,
`recordFields[].description`) wins, then this field-level `description`, then
nothing is rendered.

### Absence renders nothing (APP-TABLES-FIELD-DESCRIPTION-004)

A field that declares no `description` must render no help-text node and leave
its control without an `aria-describedby`. An empty-but-present node would be
announced as a blank by a screen reader and would open a gap under every control.
Empty strings are rejected by the schema rather than
treated as "unset", so `description: ''` can never produce that node either.

### Configuration

```yaml
tables:
  - id: 1
    name: invoices
    fields:
      - id: 1
        name: unit_price
        type: decimal
        description: Excluding VAT, in euros.
      - id: 2
        name: client_ref
        type: single-line-text
        # no description — no help text is rendered
```

### Acceptance Criteria

| Spec ID                                 | Criterion                                                                                                                      | Status |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-TABLES-FIELD-DESCRIPTION-001        | Renders the field's `description` as help text beside its auto-generated form control                                          | ✅     |
| APP-TABLES-FIELD-DESCRIPTION-002        | Associates that help text with the control via `aria-describedby`, so it is announced as the field's description               | ✅     |
| APP-TABLES-FIELD-DESCRIPTION-003        | Keeps the description visible once the user has typed, unlike a `placeholder`, which the same control loses on first keystroke | ✅     |
| APP-TABLES-FIELD-DESCRIPTION-004        | Renders no help text and sets no `aria-describedby` for a field declaring no `description`                                     | ✅     |
| APP-TABLES-FIELD-DESCRIPTION-005        | Renders the field's `description` beside the value in a record-drawer panel entry                                              | ✅     |
| APP-TABLES-FIELD-DESCRIPTION-REGRESSION | User can complete full field-description workflow                                                                              | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/tables/fields/field-types/base-field.ts` → `BaseFieldSchema.description`
- **E2E Spec**: `specs/tables/field-types/common/description.spec.ts`
