# Field-Type Storage Round-Trip — cross-dialect wire-representation parity

> **Feature Area**: Tables — Field Types — cross-dialect (SQLite + PostgreSQL) value representation
> **Schema**: `src/domain/models/app/tables/`
> **Source module**: [`src/infrastructure/database/sql/sql-type-mappings.ts`](../../../../../../src/infrastructure/database/sql/sql-type-mappings.ts) (`mapFieldTypeToDialect`)
> **Coercion layer**: [`src/domain/models/app/tables/record-transformer-service.ts`](../../../../../../src/domain/models/app/tables/record-transformer-service.ts)
> **Decision**: [DEC-027](../../../../decisions.md) (field-value wire representation)

## US-TABLES-FIELD-TYPES-CROSS-DIALECT-STORAGE-ROUNDTRIP: Field values round-trip identically across dialects

**As a** developer reading and writing records through the records API,
**I want to** see each field type's value serialize and deserialize to the **same JS type** regardless of whether the app runs on SQLite (the zero-config default) or PostgreSQL,
**so that** a client that branches on `typeof` (numbers vs strings vs arrays vs objects) behaves identically across deployments.

### Overview

Each field type has a database storage type that differs between dialects (PostgreSQL `DECIMAL`/`TEXT[]`/`JSONB`/`BOOLEAN` vs SQLite NUMERIC-affinity / JSON-as-TEXT / `INTEGER` `0`/`1`). The driver deserialization therefore diverges per dialect. The records API normalizes this divergence in [`record-transformer.ts`](../../../../../../src/domain/models/app/tables/record-transformer-service.ts) so the **wire representation is fixed and identical on both dialects**, per [DEC-027](../../../../decisions.md):

| Field type(s)                                | Wire type (both dialects) | Notes                                                             |
| -------------------------------------------- | ------------------------- | ----------------------------------------------------------------- |
| `currency` / `percentage`                    | JS **number**             | Ergonomic money/ratio numbers (`NUMERIC_FIELD_TYPES` coercion).   |
| `integer` / `number` / `rating` / `progress` | JS **number**             | Whole/bounded numbers always fit JS safe-integer range.           |
| **`decimal`**                                | JS **STRING**             | Precision-preserving escape hatch (`STRING_DECIMAL_FIELD_TYPES`). |
| `multi-select`                               | JS **array**              | SQLite JSON text is `JSON.parse`-d to match PG `TEXT[]`.          |
| `json`                                       | parsed **object/array**   | SQLite JSON text is `JSON.parse`-d to match PG `JSONB`.           |
| `checkbox`                                   | JS **boolean**            | SQLite `0`/`1` coerced to match PG `BOOLEAN`.                     |
| text family / `single-select` / `status`     | JS **string**             | VARCHAR/TEXT on both — anchor case.                               |
| `date` / `datetime`                          | ISO 8601 **string**       | PG DATE/TIMESTAMPTZ vs SQLite TEXT — same instant.                |

The matrix spec writes one representative value per storage type through `POST /api/tables/.../records`, reads it back through `GET /api/tables/.../records/:id`, and asserts an exact, dialect-consistent value AND representation type. It runs once per dialect via the `eachDialect` wrapper.

### Acceptance Criteria

| Spec ID                                                      | Criterion                                                                                                                                                                                                                                                                                                                                                                                                                                                         | Status |
| ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-FIELD-STORAGE-ROUNDTRIP-REGRESSION                | A record written with one representative value per storage type round-trips to the **same JS value AND the same JS type on both SQLite and PostgreSQL**: text/select families → string; `integer`/`rating`/`progress` → number; `currency`/`percentage` → number; **`decimal` → string** (precision-preserving); `checkbox` → boolean (incl. the `false`/`0` boundary); `date`/`datetime` → same ISO instant; `multi-select` → array; `json` → deep-equal object. | ✅     |
| APP-TABLES-FIELD-STORAGE-ROUNDTRIP-REPRESENTATION-REGRESSION | The numeric wire-**type** ruling holds identically on both SQLite and PostgreSQL: `decimal` deserializes to a JS **string** (precision-preserving escape hatch), while `currency` / `percentage` / `integer` deserialize to a JS **number** (ergonomic).                                                                                                                                                                                                          | [ ]    |

### E2E Spec File

- `specs/tables/field-types/cross-dialect/storage-roundtrip.spec.ts`

### Implementation References

- **Decision record**: [DEC-027](../../../../decisions.md) — `decimal` is a string, money/ratio types are numbers, identical on both dialects.
- **Coercion layer (enforcement)**: [`record-transformer.ts`](../../../../../../src/domain/models/app/tables/record-transformer-service.ts) — `NUMERIC_FIELD_TYPES` (number coercion, `decimal` excluded), `STRING_DECIMAL_FIELD_TYPES` (`decimal` stringification), `JSON_DESERIALIZED_FIELD_TYPES` (array/object parse), `BOOLEAN_FIELD_TYPES` (`0`/`1` → boolean).
- **Storage-type mapping**: [`mapFieldTypeToDialect`](../../../../../../src/infrastructure/database/sql/sql-type-mappings.ts) reached via [`sql-column-generators.ts`](../../../../../../src/infrastructure/database/sql/sql-column-generators.ts).
- **Dialect wrapper**: [`specs/fixtures/dialect-parameterize.ts`](../../../../../../specs/fixtures/dialect-parameterize.ts) (`eachDialect` — one sibling describe per dialect).
- **Per-type detail**: [`decimal.md`](../number/decimal.md), [`currency.md`](../number/currency.md), [`percentage.md`](../number/percentage.md), [`integer.md`](../number/integer.md) (each carries an **API Representation** line).

### Intentionally Out of Scope

- **Column-shape introspection** (`information_schema.columns`, PG error-message regexes, `REPEAT`/`generate_series` seeding) — those stay in the per-type PostgreSQL-only `@spec` tests. This matrix is BEHAVIOR (HTTP round-trip) only.
- **`precision`/`scale` configuration correctness**: covered in [`decimal.md`](../number/decimal.md). The round-trip matrix declares numeric fields WITHOUT `precision` to isolate the representation contract from it.

---

## Coverage Summary

| User Story                                            | Title                                               | Spec Count                                 | Status   |
| ----------------------------------------------------- | --------------------------------------------------- | ------------------------------------------ | -------- |
| US-TABLES-FIELD-TYPES-CROSS-DIALECT-STORAGE-ROUNDTRIP | Field values round-trip identically across dialects | 2 @regression (each runs once per dialect) | Complete |
| **Total**                                             |                                                     | **2 @regression**                          |          |
