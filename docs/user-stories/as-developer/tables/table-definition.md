# Table Definition

> **Feature Area**: Tables — Core Definition
> **Schema**: `src/domain/models/app/tables/`, `src/domain/models/app/tables/index.ts`

---

## US-TABLES-TABLE-DEFINITION-001: Table Structure and Identity

**As a** developer,
**I want to** define data tables in my application schema, including their human-readable names and unique identifiers,
**so that** I can store structured data and reference tables reliably in my application.

### Configuration

```yaml
tables:
  - id: 1
    name: products
    fields:
      - id: 1
        name: title
        type: text
        required: true
      - id: 2
        name: price
        type: decimal
        required: true
```

### Acceptance Criteria

| Spec ID                                 | Criterion                                                                                                                                                            | Status |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-001                          | PostgreSQL table is created with columns when table configuration is applied                                                                                         | ✅     |
| APP-TABLES-002                          | Table is created with correct column types for different field types                                                                                                 | ✅     |
| APP-TABLES-003                          | A custom primary key field gets a PRIMARY KEY constraint and a NOT NULL column                                                                                       | ✅     |
| APP-TABLES-004                          | UNIQUE, NOT NULL and CHECK constraints are all enforced by PostgreSQL                                                                                                | ✅     |
| APP-TABLES-005                          | Introspection queries return complete table metadata: columns, types and the unique email's index                                                                    | ✅     |
| APP-TABLES-006                          | A `single-line-text` field creates a PostgreSQL VARCHAR(255) column                                                                                                  | ✅     |
| APP-TABLES-007                          | An `email` field creates a PostgreSQL VARCHAR(255) column with UNIQUE and NOT NULL constraints                                                                       | ✅     |
| APP-TABLES-008                          | An integer field with a range creates a PostgreSQL INTEGER column with a CHECK constraint                                                                            | ✅     |
| APP-TABLES-ID-001                       | Table ID is numeric and auto-incremented                                                                                                                             | ✅     |
| APP-TABLES-ID-002                       | Table ID is unique within the application                                                                                                                            | ✅     |
| APP-TABLES-ID-003                       | Table ID is used in API routes (/api/tables/:tableId)                                                                                                                | ✅     |
| APP-TABLES-ID-004                       | Duplicate table IDs return validation error                                                                                                                          | ✅     |
| APP-TABLES-ID-005                       | Accepts simple string table IDs                                                                                                                                      | ✅     |
| APP-TABLES-ID-006                       | Ensures uniqueness across multiple tables                                                                                                                            | ✅     |
| APP-TABLES-NAME-001                     | Table names meet schema requirements when validating input, and reserved keywords are rejected                                                                       | ✅     |
| APP-TABLES-NAME-002                     | The configured table name is used correctly when processing configuration                                                                                            | ✅     |
| APP-TABLES-NAME-003                     | Table name is used for PostgreSQL table name (sanitized)                                                                                                             | ✅     |
| APP-TABLES-NAME-004                     | Empty table name returns validation error                                                                                                                            | ✅     |
| APP-TABLES-NAME-005                     | Duplicate table names return validation error                                                                                                                        | ✅     |
| APP-TABLES-TABLE-STRUCTURE-REGRESSION   | User can complete full table structure and identity workflow, including a table named to people by its labels on every surface that names it                         | ✅     |
| APP-TABLES-NAME-006                     | Records of tables named with capitals (`Clients`, `Orders`) can be created, read, updated, listed and deleted, and a lookup across them resolves, on both engines    | ✅     |
| APP-TABLES-NAME-007                     | Records of a hyphenated (`client-notes`) and a spaced (`Open Deals`) table can be created, read, updated, listed and deleted, on both engines                        | ✅     |
| APP-TABLES-NAME-008                     | A lookup from a hyphenated table into a spaced one resolves when a record is read singly and in a list, on both engines                                              | ✅     |
| APP-TABLES-TABLE-STRUCTURE-REGRESSION-2 | Every record verb answers through table names that are not bare SQL identifiers                                                                                      | ✅     |
| APP-TABLES-LABEL-001                    | A table accepts a singular `label` and a plural `labelPlural`, as plain text or as a translation key, and an empty one of either is refused with a message naming it | ✅     |
| APP-TABLES-LABEL-002                    | The command palette offers to create a record in each table by its plural label, else its singular label, else its name, and finds the action by the words shown     | ✅     |
| APP-TABLES-LABEL-003                    | A generated edit form is named after the singular label of its table, else its name                                                                                  | ✅     |
| APP-TABLES-LABEL-004                    | The command palette create dialog is titled by the singular label of its table, else its name                                                                        | ✅     |
| APP-TABLES-LABEL-005                    | The tables overview gives each table the label a person reads, beside its name                                                                                       | ✅     |
| APP-TABLES-LABEL-006                    | The weekly summary email names each table by its plural label, else its name                                                                                         | ✅     |
| APP-TABLES-LABEL-007                    | A CSV export of a labelled table is named after the table name, never its label                                                                                      | ✅     |
| APP-TABLES-LABEL-008                    | An automation error about a labelled table names the table by its name, never its label                                                                              | ✅     |

> **Validation rules**: See [table-validation.md](table-validation.md) for constraint enforcement, table name validation, field name validation, and field type validation (`APP-TABLES-011`-`013`, `023`, `028`-`044`).
>
> **Indexes**: See [table-indexes.md](table-indexes.md) for index configuration (`APP-TABLES-014`).

### A table name that boots also answers its records API (APP-TABLES-NAME-006..008)

A name may carry capitals, spaces and hyphens, and the database table is derived
from it in lowercase with underscores (`APP-TABLES-NAME-003`). The migrations
create the table under the derived name and every records query addresses it by
the same one, so a legal table name never answers 500.

### A table is named to people by its label (APP-TABLES-LABEL-001..008)

`name` is the table's identifier: the database table, the
`/api/tables/{name}` path, every reference in the config. A table may also carry
two names for people, on the pattern of a field's `label`, so an app written
with English identifiers and a French interface shows « Lignes de facture » for
`invoice_lines`:

| Property      | Names                     | Where it is read                                                                                                                                                                                                          | Fallback             |
| ------------- | ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- |
| `labelPlural` | the table as a collection | the palette's "Create new record in …", the operator console sidebar, table directory and record grid's accessible name, the `label` of each `by_table` row of `GET /api/admin/tables/overview`, the weekly summary email | `label`, then `name` |
| `label`       | one record's table        | a generated edit form's accessible name, "Edit …", and the title of the palette's create dialog                                                                                                                           | `name`               |

The singular is never guessed from the plural. Both accept a `$t:<key>`
translation key. On an app page it is resolved in the page's language; the
operator console, the overview endpoint and the weekly email resolve it in the
app's default language, since none of them is read in a page language. A label
is prose and only prose: URLs, test ids, palette action ids, exported file
names and the table named in an automation's error keep the `name`, because
each is an identifier somebody scripts against. In the operator console a
table that declares neither label is never shown by its bare `name`: the
console prints the name made readable — hyphens and underscores as spaces, a
camelCase boundary as a space, the first letter capitalised (`site_visits`
reads « Site visits ») — and so does the overview `label`. An app page keeps
the `name` as its last fallback. The console half is held by
`ADMIN-DASHBOARD-DATA-NAV-030`, `ADMIN-DASHBOARD-DATA-NAV-043` and
`ADMIN-DASHBOARD-TABLES-DATA-PAGE-012`. The
create dialog's title (`-004`), the overview `label` (`-005`) and the email
(`-006`) are pinned end to end, as are the identifiers kept by an exported
file's name (`-007`) and by an automation's error (`-008`).

```yaml
tables:
  - name: invoice_lines
    label: $t:tables.invoiceLines.one
    labelPlural: $t:tables.invoiceLines.other
    fields:
      - { id: 1, name: description, type: single-line-text }
```

### Implementation References

- **Schema**: `src/domain/models/app/tables/index.ts`
- **E2E Spec**: `specs/tables/table-definition/table-structure-and-identity.spec.ts`
- **E2E Spec (labels)**: `specs/tables/table-definition/table-structure-and-identity.spec.ts` (the "Table Display Names" block)
- **Records runtime**: `src/presentation/api/middleware/table.ts` (`tableName` context), `src/infrastructure/database/table-queries/**` (`validateTableName`)
- **Derived name**: `src/domain/kernel/sql/table-naming.ts` (`sanitizeTableName`)
- **Contract decision**: `docs/user-stories/decisions.md` — DEC-230

---

## US-TABLES-TABLE-DEFINITION-004: Primary Keys and Fields

**As a** developer,
**I want to** define fields (columns) and custom primary keys for my tables,
**so that** I can store specific data types and use natural or composite keys when needed.

### Configuration

```yaml
tables:
  - id: 1
    name: order_items
    fields:
      - id: 1
        name: order_id
        type: integer
        required: true
      - id: 2
        name: product_id
        type: integer
        required: true
    primaryKey:
      type: composite
      fields: [order_id, product_id]
```

### Acceptance Criteria

| Spec ID                         | Criterion                                                                                               | Status |
| ------------------------------- | ------------------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-PRIMARYKEY-001       | Generates sequential primary key starting at 1                                                          | ✅     |
| APP-TABLES-PRIMARYKEY-002       | Generates UUID v4 primary key when configured                                                           | ✅     |
| APP-TABLES-PRIMARYKEY-003       | Creates PRIMARY KEY constraint on auto-incremented column                                               | ✅     |
| APP-TABLES-PRIMARYKEY-004       | Rejects NULL values in primary key column                                                               | ✅     |
| APP-TABLES-PRIMARYKEY-005       | Automatically creates index on primary key column                                                       | ✅     |
| APP-TABLES-PRIMARYKEY-006       | An UPDATE of a primary key is allowed but the new value must remain unique                              | ✅     |
| APP-TABLES-PRIMARYKEY-007       | A `bigserial` primary key uses BIGINT for a larger auto-increment range                                 | ✅     |
| APP-TABLES-PRIMARYKEY-008       | Creates PRIMARY KEY on composite key fields                                                             | ✅     |
| APP-TABLES-PRIMARYKEY-009       | Rejects composite key when field is not defined                                                         | ✅     |
| APP-TABLES-PRIMARYKEY-010       | Rejects composite key when field names are duplicated                                                   | ✅     |
| APP-TABLES-PRIMARYKEY-011       | Lists records of a composite-key table that has no `id` column, with no explicit sort                   | ✅     |
| APP-TABLES-PRIMARYKEY-016       | A record created without an id in a table SQLite creates or rebuilds gets an 8-4-4-4-12 UUID            | ✅     |
| APP-TABLES-FIELDS-001           | A `fields` array with at least 1 item is accepted when validating input                                 | ✅     |
| APP-TABLES-FIELDS-002           | A `fields` array with fewer than 1 items is rejected by the minimum items rule                          | ✅     |
| APP-TABLES-FIELDS-003           | Duplicate field IDs within the same table are rejected                                                  | ✅     |
| APP-TABLES-FIELDS-004           | Duplicate field names within the same table are rejected                                                | ✅     |
| APP-TABLES-FIELDS-005           | A field name starting with a number is rejected                                                         | ✅     |
| APP-TABLES-FIELDS-006           | A field name containing special characters is rejected                                                  | ✅     |
| APP-TABLES-FIELDS-007           | A field name exceeding the maximum length is rejected                                                   | ✅     |
| APP-TABLES-FIELDS-008           | An empty field name is rejected                                                                         | ✅     |
| APP-TABLES-FIELDS-009           | Rejects invalid field type                                                                              | ✅     |
| APP-TABLES-FIELDS-010           | Rejects integer field with invalid min/max                                                              | ✅     |
| APP-TABLES-FIELDS-011           | Rejects a decimal field whose `min` is greater than its `max`                                           | ✅     |
| APP-TABLES-FIELDS-012           | Rejects single-select field without options                                                             | ✅     |
| APP-TABLES-FIELDS-013           | Rejects multi-select field without options                                                              | ✅     |
| APP-TABLES-FIELDS-014           | Rejects a decimal field with negative precision                                                         | ✅     |
| APP-TABLES-FIELDS-015           | Rejects relationship field without related table                                                        | ✅     |
| APP-TABLES-FIELDS-016           | A relationship field without `relationType` is accepted and defaults to many-to-one                     | ✅     |
| APP-TABLES-FIELDS-017           | A field named after a SQL keyword such as `values` or `window` boots and stores records on both engines | ✅     |
| APP-TABLES-PK-FIELDS-REGRESSION | User can complete full primary key and fields workflow                                                  | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/tables/index.ts`

---

## US-TABLES-TABLE-DEFINITION-007: Composite Key Record Addressing

**As a** developer,
**I want to** be told plainly when a table's declared key cannot be spelled in one URL segment,
**so that** a single-record request against a composite-key table fails with an answer I can act on rather than a server error.

`/api/tables/:tableId/records/:recordId` spends one path segment on the record's
identity. A table declaring `primaryKey: { type: 'composite', fields: [...] }`
over fields other than `id` has no `id` column at all — the DDL generator
suppresses it, because the composite constraint already keys the relation — so
no value a caller could put in that segment would ever match.

The contract is an explicit refusal naming the key columns, identical on both
engines because it fires before any SQL runs.

### Acceptance Criteria

| Spec ID                   | Criterion                                                                                 | Status |
| ------------------------- | ----------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-PRIMARYKEY-012 | Refuses to read a single record of a composite-key table by id, naming the key columns    | ✅     |
| APP-TABLES-PRIMARYKEY-013 | Refuses to update a single record of a composite-key table by id, naming the key columns  | ✅     |
| APP-TABLES-PRIMARYKEY-014 | Refuses to delete a single record of a composite-key table by id, naming the key columns  | ✅     |
| APP-TABLES-PRIMARYKEY-015 | Refuses to restore a single record of a composite-key table by id, naming the key columns | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/tables/primary-key.ts`
- **E2E Spec**: `specs/tables/table-definition/composite-key-record-addressing.spec.ts`

---

## US-TABLES-TABLE-DEFINITION-006: Data Types and Operations

**As a** developer,
**I want to** define fields with specific PostgreSQL data types, modify table schemas after creation, perform CRUD operations, and reference authenticated users,
**so that** my data is stored with the correct column types, my data model can evolve, and I can manage records and track ownership.

### Acceptance Criteria

| Spec ID                        | Criterion                                                                 | Status |
| ------------------------------ | ------------------------------------------------------------------------- | ------ |
| APP-TABLES-009                 | Decimal field creates PostgreSQL NUMERIC(10,2) column                     | ✅     |
| APP-TABLES-010                 | Checkbox field creates PostgreSQL BOOLEAN column with DEFAULT             | ✅     |
| APP-TABLES-020                 | Datetime field creates PostgreSQL TIMESTAMP with DEFAULT NOW()            | ✅     |
| APP-TABLES-021                 | Single-select field creates VARCHAR with CHECK constraint                 | ✅     |
| APP-TABLES-015                 | ALTER TABLE adds new column with correct type                             | ✅     |
| APP-TABLES-016                 | DROP COLUMN removes column and keeps remaining columns                    | ✅     |
| APP-TABLES-022                 | DROP TABLE removes table completely                                       | ✅     |
| APP-TABLES-017                 | INSERT returns row with generated ID                                      | ✅     |
| APP-TABLES-018                 | UPDATE modifies row and returns new value                                 | ✅     |
| APP-TABLES-019                 | DELETE removes row and decreases row count                                | ✅     |
| APP-TABLES-024                 | User reference fields require auth config                                 | ✅     |
| APP-TABLES-025                 | Created-by field requires auth config                                     | ✅     |
| APP-TABLES-026                 | Updated-by field requires auth config                                     | ✅     |
| APP-TABLES-027                 | User fields accepted when auth config is present                          | ✅     |
| APP-TABLES-DATA-OPS-REGRESSION | User can complete full data types, schema modification, and CRUD workflow | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/tables/index.ts`

---

## Regression Tests

| Spec ID                                 | Workflow                                                       | Status |
| --------------------------------------- | -------------------------------------------------------------- | ------ |
| `APP-TABLES-TABLE-STRUCTURE-REGRESSION` | Developer defines tables, names, and IDs correctly             | `[x]`  |
| `APP-TABLES-PK-FIELDS-REGRESSION`       | Developer defines primary keys and table fields correctly      | `[x]`  |
| `APP-TABLES-DATA-OPS-REGRESSION`        | Developer uses data types, modifies schemas, and performs CRUD | `[x]`  |

---

## Coverage Summary

| User Story                     | Title                        | Spec Count            | Status   |
| ------------------------------ | ---------------------------- | --------------------- | -------- |
| US-TABLES-TABLE-DEFINITION-001 | Table Structure and Identity | 19 + 1 regression     | Complete |
| US-TABLES-TABLE-DEFINITION-004 | Primary Keys and Fields      | 26 + 1 regression     | Complete |
| US-TABLES-TABLE-DEFINITION-006 | Data Types and Operations    | 14 + 1 regression     | Complete |
| **Total**                      |                              | **59 + 3 regression** |          |
