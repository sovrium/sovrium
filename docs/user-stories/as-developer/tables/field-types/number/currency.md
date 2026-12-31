# Currency Fields

> **Feature Area**: Tables - Field Types - Currency
> **Schema**: `src/domain/models/app/tables/`

---

## US-TABLES-FIELD-TYPES-NUMBER-CURRENCY: Currency Fields

**As a** developer,
**I want to** define currency fields for monetary values,
**so that** I can store prices with currency codes.

**API Representation** (DEC-027): A `currency` field value is returned as a JS **number** on the records API wire (e.g. `1234.5`, not `"1234.5"`) — **identical on both SQLite and PostgreSQL**. Money values stay ergonomic numbers (matching Airtable/Notion's Currency → JSON number convention). The cross-dialect contract is enforced by `record-transformer.ts` (`currency` is in `NUMERIC_FIELD_TYPES`, so the PostgreSQL string read-back is coerced to a number) and asserted by `APP-TABLES-FIELD-STORAGE-ROUNDTRIP-REGRESSION`. If you need exact arbitrary-precision storage instead, use `decimal`, which is returned as a string.

### Configuration

```yaml
tables:
  - id: 1
    name: transactions
    fields:
      - id: 1
        name: amount
        type: currency
        required: true
        currency: USD
        precision: 2
```

### Acceptance Criteria

| Spec ID                                    | Criterion                                                                                   | Status |
| ------------------------------------------ | ------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-FIELD-TYPES-CURRENCY-001        | Creates PostgreSQL DECIMAL column                                                           | ✅     |
| APP-TABLES-FIELD-TYPES-CURRENCY-002        | Rejects values outside the min/max range enforced by the CHECK constraint                   | ✅     |
| APP-TABLES-FIELD-TYPES-CURRENCY-003        | Enforces NOT NULL and UNIQUE constraints when the currency field is `required` and `unique` | ✅     |
| APP-TABLES-FIELD-TYPES-CURRENCY-004        | Applies the DEFAULT value when a row is inserted without providing a value                  | ✅     |
| APP-TABLES-FIELD-TYPES-CURRENCY-005        | A currency field a view sorts on gets a btree index for fast queries                        | ✅     |
| APP-TABLES-FIELD-TYPES-CURRENCY-REGRESSION | User can complete full currency workflow                                                    | ✅     |

### How an amount reads on a page

A page prints a currency amount in its own language: on a non-English page the
language decides where the symbol goes and how the digits are grouped, except
for whichever of the two the field declares. A field declaring
`thousandsSeparator: space` and no `symbolPosition` reads `9 600 €` on a French
page and `€9 600` on an English one; declaring `symbolPosition` places the
symbol by hand on every page. The records API has no page and stays
locale-neutral. Rendering is pinned where it happens — the grid
(`APP-PAGES-DATATABLE-086`, `APP-PAGES-DATATABLE-DISPLAYCFG-005`) and the kanban
card footer (`APP-PAGES-KANBAN-026`) — in
[`pages/data-components/data-table.md`](../../../pages/data-components/data-table.md)
and [`pages/data-components/data-kanban.md`](../../../pages/data-components/data-kanban.md).

### `precision` is the number of decimal places

`precision: N` is the SQL **scale**, as on a `decimal` field, and `precision: 0` stores whole values: see [`decimal.md`](decimal.md).

### Implementation References

---
