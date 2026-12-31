# Integer Fields

> **Feature Area**: Tables - Field Types - Integer
> **Schema**: `src/domain/models/app/tables/`

---

## US-TABLES-FIELD-TYPES-NUMBER-INTEGER: Integer Fields

**As a** developer,
**I want to** define integer fields for whole numbers,
**so that** I can store counts, quantities, and IDs.

**API Representation** (DEC-027): An `integer` field value (and the related whole/bounded numeric types `number` / `rating` / `progress`) is returned as a JS **number** on the records API wire (e.g. `42`, not `"42"`) — **identical on both SQLite and PostgreSQL**. On PostgreSQL an `integer` field is a 32-bit `INTEGER` column, in a new app as in an existing one; an app that needs whole numbers past 2,147,483,647 stores the field in a domain over `bigint` it declares in `postgres.columns` (DEC-1842 Amendment 2). SQLite stores 64-bit integers. Values are returned as ergonomic numbers (matching Airtable/Notion's Number → JSON number convention). The cross-dialect contract is enforced by `record-transformer.ts` (`integer`/`number` are in `NUMERIC_FIELD_TYPES`) and asserted by `APP-TABLES-FIELD-STORAGE-ROUNDTRIP-REGRESSION`. For arbitrary-precision fractional values, use `decimal` (returned as a string); for money/ratio, use `currency` / `percentage` (returned as numbers).

### Configuration

```yaml
tables:
  - id: 1
    name: inventory
    fields:
      - id: 1
        name: quantity
        type: integer
        required: true
        min: 0
      - id: 2
        name: priority
        type: integer
        default: 0
        min: 1
        max: 10
```

### Acceptance Criteria

| Spec ID                                   | Criterion                                                                                                                                                                                                                               | Status |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-FIELD-TYPES-INTEGER-001        | Creates PostgreSQL INTEGER column                                                                                                                                                                                                       | ✅     |
| APP-TABLES-FIELD-TYPES-INTEGER-002        | Enforces CHECK constraint for min value                                                                                                                                                                                                 | ✅     |
| APP-TABLES-FIELD-TYPES-INTEGER-003        | Enforces NOT NULL and UNIQUE constraints when the integer field is `required` and `unique`                                                                                                                                              | ✅     |
| APP-TABLES-FIELD-TYPES-INTEGER-004        | Applies the DEFAULT value when a row is inserted without providing a value                                                                                                                                                              | ✅     |
| APP-TABLES-FIELD-TYPES-INTEGER-005        | An integer field a view sorts on gets a btree index for fast numerical queries                                                                                                                                                          | ✅     |
| APP-TABLES-FIELD-TYPES-INTEGER-006        | Creating a record with a fraction for an integer field is refused with 400 naming the field, and nothing is stored, on SQLite and PostgreSQL                                                                                            | ✅     |
| APP-TABLES-FIELD-TYPES-INTEGER-007        | Updating an integer field with a fraction is refused with 400 and the record keeps its value, while a row already holding a fraction stays editable through its other fields                                                            | ✅     |
| APP-TABLES-FIELD-TYPES-INTEGER-008        | A batch create or a batch update carrying a fraction for an integer field is refused whole, and no record is written                                                                                                                    | ✅     |
| APP-TABLES-FIELD-TYPES-INTEGER-009        | An upsert carrying a fraction for an integer field is refused, on the update of a matched record as on an insert                                                                                                                        | ✅     |
| APP-TABLES-FIELD-TYPES-INTEGER-010        | An import row carrying a fraction for an integer field is refused and not written                                                                                                                                                       | ✅     |
| APP-TABLES-FIELD-TYPES-INTEGER-011        | A hosted form answer holding a fraction for an integer field is refused with 400 saying the answer must be a whole number, and nothing is stored                                                                                        | ✅     |
| APP-TABLES-FIELD-TYPES-INTEGER-012        | An automation record step writing a fraction to an integer field fails its run with the field named, and the record is unchanged                                                                                                        | ✅     |
| APP-TABLES-FIELD-TYPES-INTEGER-013        | A seed file holding a fraction for an integer field is refused before anything is written, naming the file, the row, the field and the value                                                                                            | ✅     |
| APP-TABLES-FIELD-TYPES-INTEGER-035        | On PostgreSQL, a value past 2147483647 written to an integer field is refused with 400 naming the field and its range, and nothing is stored                                                                                            | ✅     |
| APP-TABLES-FIELD-TYPES-INTEGER-036        | On PostgreSQL, an integer field the app stores in a domain over `bigint` converts its existing column keeping every value, then stores, reads, filters and sorts whole numbers past 2147483647, up to 9007199254740991, as JSON numbers | ✅     |
| APP-TABLES-FIELD-TYPES-INTEGER-REGRESSION | User can complete full integer workflow                                                                                                                                                                                                 | ✅     |

### Implementation References

---
