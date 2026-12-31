# Formula Fields — Core Functionality

> **Feature Area**: Tables - Field Types - Formula
> **Schema**: `src/domain/models/app/tables/`

---

## US-TABLES-FIELD-TYPES-ADVANCED-FORMULA-CORE: Core Formula Functionality

**As a** developer,
**I want to** define formula fields with basic expressions,
**so that** I can compute values from arithmetic, text, conditionals, and built-in functions.

### Acceptance Criteria

| Spec ID                                                  | Criterion                                                                         | Status |
| -------------------------------------------------------- | --------------------------------------------------------------------------------- | ------ |
| APP-TABLES-FIELD-TYPES-FORMULA-001                       | Creates GENERATED ALWAYS AS column for arithmetic formula                         | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-002                       | Performs text concatenation with GENERATED column                                 | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-003                       | Supports conditional expressions with CASE WHEN                                   | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-004                       | Applies mathematical functions like ROUND                                         | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-005                       | Evaluates boolean date logic for overdue detection                                | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-128                       | Computes a base-table arithmetic formula on BOTH dialects (SQLite included)       | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-129                       | Computes a formula field ADDED to an existing table (ALTER TABLE ADD COLUMN path) | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-SQLITE-COMPUTE-REGRESSION | Developer reads computed formula values on both dialects                          | [ ]    |

> **Base-table formulas compute on both engines (FORMULA-128, -129).** SQLite is
> the zero-config default, so a formula over base columns is a generated column
> there too: `translateFormulaToSqlite`
> (`src/infrastructure/database/formula/formula-sqlite-translation.ts`) maps the
> functions that differ and refuses, when the table is created, the ones SQLite
> has no equivalent for.
>
> **STORED vs VIRTUAL**: on SQLite, `CREATE TABLE` accepts
> both, `ALTER TABLE ADD COLUMN ... VIRTUAL` works, and
> `ALTER TABLE ADD COLUMN ... STORED` **fails** ("cannot add a STORED column").
> VIRTUAL is therefore the only spelling valid on both the create and the
> schema-evolution path, which is what FORMULA-129 pins. Postgres keeps STORED,
> which its GENERATED columns require.
>
> A formula that references a `rollup`, `lookup` or `count`, which exist only in
> the table's VIEW, is computed in that view instead: see
> `docs/user-stories/as-developer/tables/field-types/advanced/formula-rollup.md`.

### A formula that is money

A formula field may declare the display properties a `currency` field accepts
(`format: currency`, `currency`, `precision`, `symbolPosition`,
`negativeFormat`, `thousandsSeparator`). Declared, its numeric result reads as
an amount in every grid — including one whose column repeats no format and the
grid that derives its columns from the table — exactly as a `currency` field's
cell reads, in the page language: `€46 800` in English, `46 800 €` in French.
Pinned by `APP-PAGES-DATATABLE-DISPLAYCFG-004` and
`APP-PAGES-DATATABLE-DISPLAYCFG-006` in
[`pages/data-components/data-table.md`](../../../../pages/data-components/data-table.md).

### Implementation References

- **Schema**: `src/domain/models/app/tables/`
- **E2E Spec**: `specs/tables/field-types/advanced/formula/`
