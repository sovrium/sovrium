# Decimal Fields

> **Feature Area**: Tables - Field Types - Decimal
> **Schema**: `src/domain/models/app/tables/`

---

## US-TABLES-FIELD-TYPES-NUMBER-DECIMAL: Decimal Fields

**As a** developer,
**I want to** define decimal fields for precise numeric values,
**so that** I can store prices, measurements, and calculations without floating-point errors.

**API Representation** (DEC-027): A `decimal` field value is returned as a JS **string** on the records API wire (e.g. `"19.99"`, not `19.99`) — **identical on both SQLite and PostgreSQL**. `decimal` is the precision-preserving escape hatch: stringifying mirrors PostgreSQL's own `numeric → string` driver behavior so arbitrary precision/scale survives the round-trip without binary-float loss beyond 2^53. If you want an ergonomic JS number instead, use `currency` (money) or `percentage` (ratio), which are returned as numbers. The cross-dialect contract is enforced by `record-transformer.ts` (`decimal` is excluded from numeric coercion and stringified separately) and asserted by `APP-TABLES-FIELD-STORAGE-ROUNDTRIP-REGRESSION`.

### Configuration

```yaml
tables:
  - id: 1
    name: products
    fields:
      - id: 1
        name: price
        type: decimal
        required: true
        precision: 2
        min: 0
```

### Acceptance Criteria

| Spec ID                                             | Criterion                                                                                                                                                       | Status |
| --------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-FIELD-TYPES-DECIMAL-001                  | Creates PostgreSQL DECIMAL/NUMERIC column                                                                                                                       | ✅     |
| APP-TABLES-FIELD-TYPES-DECIMAL-002                  | Enforces CHECK constraint for min value                                                                                                                         | ✅     |
| APP-TABLES-FIELD-TYPES-DECIMAL-003                  | Enforces NOT NULL and UNIQUE constraints when the decimal field is `required` and `unique`                                                                      | ✅     |
| APP-TABLES-FIELD-TYPES-DECIMAL-004                  | Applies the DEFAULT value when a row is inserted without providing a value                                                                                      | ✅     |
| APP-TABLES-FIELD-TYPES-DECIMAL-005                  | A decimal field a view sorts on gets a btree index for fast numerical queries                                                                                   | ✅     |
| APP-TABLES-FIELD-TYPES-DECIMAL-REGRESSION           | User can complete full decimal workflow                                                                                                                         | ✅     |
| APP-TABLES-FIELD-TYPES-NUMERIC-PRECISION-REGRESSION | `precision` maps to SQL scale; decimal/currency/percentage values with an integer part fit, cross-dialect (`numeric-precision.spec.ts`)                         | ✅     |
| APP-TABLES-FIELD-TYPES-DECIMAL-006                  | `number` validates as an alias of `decimal` and takes its options and rules, while a type that exists nowhere (`foobar`) is refused with the known types listed | ✅     |

### `number` is an alias of `decimal`

`type: number` is a catalogued field type that means exactly `type: decimal`: the same options (`precision`, `min`, `max`, `default`), the same `DECIMAL` storage, the same records-API representation and the same behaviour everywhere. It exists because `number` is the name people reach for first. `sovrium validate` checks a `number` field's options like a `decimal`'s and refuses a type it does not know, listing the types it does (the recognition rules themselves are described in [Config Validation](../../../cli/config-validation.md)).

### `precision` is the SQL scale

A `precision: N` option on `decimal` (and on `currency` / `percentage`) is the **number of decimal places** ("Number of decimal places (1-10)" per the schema) — i.e. the SQL **scale**, NOT the SQL total-digit precision. It maps to PostgreSQL `NUMERIC(18 + N, N)`: scale `N`, plus a generous 18-digit integer-part allowance so values with an integer part fit (`specialCasePostgresType` in [`src/infrastructure/database/sql/sql-type-mappings.ts`](../../../../../../src/infrastructure/database/sql/sql-type-mappings.ts), reached via `mapFieldTypeToDialect` from [`src/infrastructure/database/sql/sql-column-generators.ts`](../../../../../../src/infrastructure/database/sql/sql-column-generators.ts)).

`percentage` / `currency` allow `precision: 0` (whole values) → `NUMERIC(18,0)`. `APP-TABLES-FIELD-TYPES-NUMERIC-PRECISION-REGRESSION` holds the rule on both engines. This is orthogonal to the wire-representation contract ([DEC-027](../../../../decisions.md)).

### Implementation References
