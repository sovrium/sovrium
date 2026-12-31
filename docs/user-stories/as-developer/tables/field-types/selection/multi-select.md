# Multi-Select Fields

> **Feature Area**: Tables - Field Types - Multi-Select
> **Schema**: `src/domain/models/app/tables/`

---

## US-TABLES-FIELD-TYPES-SELECTION-MULTI-SELECT: Multi-Select Fields

**As a** developer,
**I want to** define multi-select fields for multiple choices,
**so that** users can select multiple values from a list.

### Configuration

```yaml
tables:
  - id: 1
    name: articles
    fields:
      - id: 1
        name: tags
        type: multi-select
        options:
          - tech
          - news
          - tutorial
```

### Acceptance Criteria

| Spec ID                                          | Criterion                                                                                                                                                                                                                     | Status |
| ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-FIELD-TYPES-MULTI-SELECT-001          | Creates a PostgreSQL TEXT ARRAY column                                                                                                                                                                                        | ✅     |
| APP-TABLES-FIELD-TYPES-MULTI-SELECT-002          | Allows storing multiple values from the predefined `options` in one row                                                                                                                                                       | ✅     |
| APP-TABLES-FIELD-TYPES-MULTI-SELECT-003          | Rejects a NULL value when the multi-select field is `required`                                                                                                                                                                | ✅     |
| APP-TABLES-FIELD-TYPES-MULTI-SELECT-004          | Applies the DEFAULT value when a row is inserted without providing a value                                                                                                                                                    | ✅     |
| APP-TABLES-FIELD-TYPES-MULTI-SELECT-005          | A multi-select field a view sorts on gets no index: a btree serves no tag lookup                                                                                                                                              | ✅     |
| APP-TABLES-FIELD-TYPES-MULTI-SELECT-006          | Rejects a multi-select configured with an empty options array                                                                                                                                                                 | ✅     |
| APP-TABLES-FIELD-TYPES-MULTI-SELECT-007          | Rejects a multi-select configured with duplicate option values                                                                                                                                                                | ✅     |
| APP-TABLES-FIELD-TYPES-MULTI-SELECT-008          | Rejects a multi-select whose `maxSelections` exceeds the options length                                                                                                                                                       | ✅     |
| APP-TABLES-FIELD-TYPES-MULTI-SELECT-009          | Accepts object options `{ value, label? }` (mixed with bare strings, no migration); the stored value / member CHECK constraint / `default[]` use the option `value`, while `label` (which may be a `$t:` key) is display-only | ✅     |
| APP-TABLES-FIELD-TYPES-MULTI-SELECT-010          | Rejects a SQLite record create with 422 when a `multi-select` value is not a declared option                                                                                                                                  | ✅     |
| APP-TABLES-FIELD-TYPES-MULTI-SELECT-011          | Rejects a SQLite record update with 422 when a `multi-select` value is not a declared option                                                                                                                                  | ✅     |
| APP-TABLES-FIELD-TYPES-MULTI-SELECT-012          | Accepts with 201 a SQLite record create whose `multi-select` values are all declared options                                                                                                                                  | ✅     |
| APP-TABLES-FIELD-TYPES-MULTI-SELECT-013          | Rejects a record create with 400 when a `multi-select` selects more values than `maxSelections` allows                                                                                                                        | ✅     |
| APP-TABLES-FIELD-TYPES-MULTI-SELECT-020          | Rejects a batch record create with 422 when a `multi-select` value is not a declared option, persisting none of the batch                                                                                                     | ✅     |
| APP-TABLES-FIELD-TYPES-MULTI-SELECT-021          | Rejects a batch record update with 422 when a `multi-select` value is not a declared option, leaving the targeted row unchanged                                                                                               | ✅     |
| APP-TABLES-FIELD-TYPES-MULTI-SELECT-022          | Rejects an upsert with 422 when a `multi-select` value is not a declared option, persisting nothing                                                                                                                           | ✅     |
| APP-TABLES-FIELD-TYPES-MULTI-SELECT-023          | On SQLite, a `single-select` that becomes a `multi-select` keeps each record's choice, read by filters and views as its one value                                                                                             | ✅     |
| APP-TABLES-FIELD-TYPES-MULTI-SELECT-REGRESSION   | User can complete full multi-select workflow                                                                                                                                                                                  | ✅     |
| APP-TABLES-FIELD-TYPES-MULTI-SELECT-REGRESSION-2 | The `multi-select` option and `maxSelections` rules are enforced identically on every write path and engine                                                                                                                   | ⏳     |

### Configuration — object options (translatable labels)

```yaml
tables:
  - id: 1
    name: articles
    fields:
      - id: 1
        name: tags
        type: multi-select
        options:
          - { value: tech, label: $t:tagTech } # object form: stable value + $t: display label
          - { value: news, label: $t:tagNews }
          - tutorial # bare strings remain valid and may be mixed in
        default: [tech] # array of option VALUES (never labels)
```

### Option enforcement on the write path (010-013)

Membership in `options` and the `maxSelections` count are checked on the shared write path, where both
engines meet: one rule in the domain validators, run by the create path and by the update path, before
anything is written. On PostgreSQL a `CHECK (col <@ ARRAY[...]::text[])` backs the membership rule;
SQLite prohibits subqueries inside `CHECK`, so the write path alone holds it there.

| Violation                               | Status | Envelope                                                               | Same as                                       |
| --------------------------------------- | ------ | ---------------------------------------------------------------------- | --------------------------------------------- |
| Value is not a declared option          | 422    | `FieldFormatError` — `code: VALIDATION_ERROR`, `field`, `errors[]`     | `email` / `url` format violations             |
| Selection count exceeds `maxSelections` | 400    | `FieldValidationError` — `code: VALIDATION_ERROR`, `field`, `errors[]` | `maxFiles` on a `multiple-attachments` column |

### Implementation References

- **Schema**: `src/domain/models/app/tables/fields/field-types/selection/multi-select-field.ts` (`options: createOptionsSchema('multi-select')`) → `src/domain/models/app/tables/fields/field-types/validation-utils.ts` — `SelectOptionSchema` (`string | { value, label? }` union), `optionValue()` / `optionLabel()` normalizers. `maxSelections` counts options regardless of form
- **E2E spec**: `specs/tables/field-types/selection/multi-select.spec.ts` (APP-TABLES-FIELD-TYPES-MULTI-SELECT-009 object-option member CHECK-on-value; 010-013 records-API write-path enforcement, rolled up cross-dialect by APP-TABLES-FIELD-TYPES-MULTI-SELECT-REGRESSION-2 under `eachDialect`)
- **Member CHECK generator**: `src/infrastructure/database/sql/sql-check-constraints.ts` — `generateMultiSelectConstraints` (PostgreSQL `<@` containment; returns `[]` on SQLite)
- **Write-path rule (010-013)**: `src/domain/models/app/tables/column-formats-validation.ts` (shared rule) → `src/application/use-cases/tables/field-rules.ts` (`validateFieldFormats`, create) and `src/presentation/api/tables/record-update-guards.ts` (`validateUpdateFieldFormats`, update); status envelopes in `src/presentation/api/middleware/validation.ts`
- **Related**: [../../../forms/i18n.md](../../../forms/i18n.md) — APP-FORMS-145 resolves an option's `$t:` `label` for display when the column is rendered in a form

---
