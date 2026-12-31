# Label Field Property

> **Feature Area**: Tables - Field Types - Common Properties
> **Schema**: `src/domain/models/app/tables/`

---

## US-TABLES-FIELD-TYPES-COMMON-LABEL: Label Field Property

**As a** developer,
**I want to** give a field an external display name,
**so that** end users read human wording instead of my database identifier.

`name` is an INTERNAL identifier, constrained to lowercase/underscore/63-char
database naming. `label` separates the two audiences: `name` stays the
database/API identifier, `label` is what a human reads.

**Resolution order on every surface**: a surface-level override
(`recordFields[].label`, `columns[].label`, `fields[].label`) wins, then this
field-level `label`, then each surface's own fallback.

### The fallback for a field declaring no label (APP-TABLES-FIELD-LABEL-004)

Adopting `label` is an opt-in per field. When a field declares none, each
surface falls back on its own rule:

| Surface                               | Fallback for a field named `unit_price` | Where                                                               |
| ------------------------------------- | --------------------------------------- | ------------------------------------------------------------------- |
| Record-drawer panel entry             | `unit_price` — RAW, verbatim            | `islands/overlays/record-drawer-content.tsx` (`{field.name}`)       |
| Table column header                   | `Unit Price` — HUMANIZED                | `islands/data-table/formatting.tsx` (`humanizeFieldName(name)`)     |
| Auto-generated form control `<label>` | `Unit Price` — HUMANIZED                | `crud-form/crud-form-field-resolver.ts` (`humanizeFieldName(name)`) |

A header is the column's `label`, else the field's `label`, else the name made
readable by the rule the form uses (`unit_price` → `Unit Price`, DEC-620).
APP-TABLES-FIELD-LABEL-004 pins each surface's fallback so none drifts unnoticed.

### `button` is the one field type without a `label`

`button` already spends the top-level `label` key on its own required button
TEXT, and `Schema.extend` throws at module-import time on a duplicated key. So
`button` builds on `BaseFieldWithoutLabelSchema` and keeps its own `label`; its
column heading falls back to its `name` made readable, like any unlabelled field. The two properties are
genuinely different things that collided on a name — a field's `label` is the
COLUMN's display name, a button field's `label` is the text printed INSIDE the
button.

### Configuration

```yaml
tables:
  - id: 1
    name: invoices
    fields:
      - id: 1
        name: unit_price
        type: decimal
        label: Prix unitaire
      - id: 2
        name: client_ref
        type: single-line-text
        # no label — keeps this surface's existing fallback
```

### Acceptance Criteria

| Spec ID                           | Criterion                                                                                                                            | Status |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-TABLES-FIELD-LABEL-001        | Names a record-drawer panel entry with the field's `label` instead of the raw `name`                                                 | ✅     |
| APP-TABLES-FIELD-LABEL-002        | Labels an auto-generated form control with the field's `label` instead of the humanized `name`                                       | ✅     |
| APP-TABLES-FIELD-LABEL-003        | Titles an auto-generated table column header with the field's `label` instead of the raw `name`                                      | ✅     |
| APP-TABLES-FIELD-LABEL-004        | For a field declaring no `label`: the raw `name` in the drawer, and the name made readable in the column header and the form control | ✅     |
| APP-TABLES-FIELD-LABEL-REGRESSION | User can complete full field-label workflow                                                                                          | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/tables/fields/field-types/base-field.ts` → `BaseFieldSchema.label`
- **E2E Spec**: `specs/tables/field-types/common/label.spec.ts`
