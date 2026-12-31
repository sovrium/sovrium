# Percentage Fields

> **Feature Area**: Tables - Field Types - Percentage
> **Schema**: `src/domain/models/app/tables/`

---

## US-TABLES-FIELD-TYPES-NUMBER-PERCENTAGE: Percentage Fields

**As a** developer,
**I want to** define percentage fields for ratio values,
**so that** I can store completion rates, discounts, and ratios.

**API Representation** (DEC-027): A `percentage` field value is returned as a JS **number** on the records API wire (e.g. `33.3`, not `"33.3"`) — **identical on both SQLite and PostgreSQL**. Ratio values stay ergonomic numbers (matching Airtable/Notion's Percent → JSON number convention). The cross-dialect contract is enforced by `record-transformer.ts` (`percentage` is in `NUMERIC_FIELD_TYPES`, so the PostgreSQL string read-back is coerced to a number) and asserted by `APP-TABLES-FIELD-STORAGE-ROUNDTRIP-REGRESSION`. If you need exact arbitrary-precision storage instead, use `decimal`, which is returned as a string.

### Configuration

```yaml
tables:
  - id: 1
    name: tasks
    fields:
      - id: 1
        name: completion
        type: percentage
        default: 0
        min: 0
        max: 100
```

### Acceptance Criteria

| Spec ID                                      | Criterion                                                                                     | Status |
| -------------------------------------------- | --------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-FIELD-TYPES-PERCENTAGE-001        | Creates PostgreSQL DECIMAL column                                                             | ✅     |
| APP-TABLES-FIELD-TYPES-PERCENTAGE-002        | Rejects values outside the min/max range enforced by the CHECK constraint                     | ✅     |
| APP-TABLES-FIELD-TYPES-PERCENTAGE-003        | Enforces NOT NULL and UNIQUE constraints when the percentage field is `required` and `unique` | ✅     |
| APP-TABLES-FIELD-TYPES-PERCENTAGE-004        | Applies the DEFAULT value when a row is inserted without providing a value                    | ✅     |
| APP-TABLES-FIELD-TYPES-PERCENTAGE-005        | A percentage field a view sorts on gets a btree index for fast queries                        | ✅     |
| APP-TABLES-FIELD-TYPES-PERCENTAGE-REGRESSION | User can complete full percentage workflow                                                    | ✅     |

### `precision` is the number of decimal places

`precision: N` is the SQL **scale**, as on a `decimal` field, and `precision: 0` stores whole values: see [`decimal.md`](decimal.md).

### Implementation References

---
