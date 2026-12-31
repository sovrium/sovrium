# Single-Select Fields

> **Feature Area**: Tables - Field Types - Single-Select
> **Schema**: `src/domain/models/app/tables/`

---

## US-TABLES-FIELD-TYPES-SELECTION-SINGLE-SELECT: Single-Select Fields

**As a** developer,
**I want to** define single-select fields with predefined options,
**so that** users can choose one value from a list.

### Configuration

```yaml
tables:
  - id: 1
    name: tasks
    fields:
      - id: 1
        name: priority
        type: single-select
        required: true
        options:
          - low
          - medium
          - high
        default: medium
```

### Acceptance Criteria

| Spec ID                                         | Criterion                                                                                                                                                                                                            | Status |
| ----------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-FIELD-TYPES-SINGLE-SELECT-001        | Creates PostgreSQL VARCHAR column                                                                                                                                                                                    | ✅     |
| APP-TABLES-FIELD-TYPES-SINGLE-SELECT-002        | Enforces CHECK constraint for valid options                                                                                                                                                                          | ✅     |
| APP-TABLES-FIELD-TYPES-SINGLE-SELECT-003        | Rejects a NULL value when the single-select field is `required`                                                                                                                                                      | ✅     |
| APP-TABLES-FIELD-TYPES-SINGLE-SELECT-004        | Applies the DEFAULT value when a row is inserted without providing a value                                                                                                                                           | ✅     |
| APP-TABLES-FIELD-TYPES-SINGLE-SELECT-005        | A single-select field a view filters on gets a btree index for fast queries                                                                                                                                          | ✅     |
| APP-TABLES-FIELD-TYPES-SINGLE-SELECT-006        | Rejects a single-select field configured with an empty options array                                                                                                                                                 | ✅     |
| APP-TABLES-FIELD-TYPES-SINGLE-SELECT-007        | Rejects a single-select field configured with duplicate option values                                                                                                                                                | ✅     |
| APP-TABLES-FIELD-TYPES-SINGLE-SELECT-008        | Accepts object options `{ value, label? }` (mixed with bare strings, no migration); the stored value / CHECK constraint / `default` use the option `value`, while `label` (which may be a `$t:` key) is display-only | ✅     |
| APP-TABLES-FIELD-TYPES-SINGLE-SELECT-009        | Creating a record through the records API with a value that is not a declared option (a display label included) is refused with 422 naming the field and listing the allowed values, before anything is written      | ✅     |
| APP-TABLES-FIELD-TYPES-SINGLE-SELECT-010        | Updating a record to a value that is not a declared option is refused with the same 422, and the stored value is left unchanged                                                                                      | ✅     |
| APP-TABLES-FIELD-TYPES-SINGLE-SELECT-011        | A batch create in which one row carries an undeclared option is refused as a whole with 422 naming the field, and no row is written                                                                                  | ✅     |
| APP-TABLES-FIELD-TYPES-SINGLE-SELECT-REGRESSION | User can complete full single-select workflow                                                                                                                                                                        | ✅     |

### Configuration — object options (translatable labels)

```yaml
tables:
  - id: 1
    name: tasks
    fields:
      - id: 1
        name: priority
        type: single-select
        options:
          - { value: low, label: $t:priorityLow } # object form: stable value + $t: display label
          - { value: high, label: $t:priorityHigh }
          - urgent # bare strings remain valid and may be mixed in
        default: low # matches an option VALUE (never a label)
```

### Implementation References

- **Schema**: `src/domain/models/app/tables/fields/field-types/selection/single-select-field.ts` (`options: createOptionsSchema('single-select')`) → `src/domain/models/app/tables/fields/field-types/validation-utils.ts` — `SelectOptionSchema` (`string | { value, label? }` union), `optionValue()` / `optionLabel()` normalizers
- **E2E spec**: `specs/tables/field-types/selection/single-select.spec.ts` (APP-TABLES-FIELD-TYPES-SINGLE-SELECT-008 object-option CHECK-on-value)
- **Related**: [../../../forms/i18n.md](../../../forms/i18n.md) — APP-FORMS-145 resolves an option's `$t:` `label` for display when the column is rendered in a form

---
