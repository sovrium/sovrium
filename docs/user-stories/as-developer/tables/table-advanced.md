# Table Advanced

> **Feature Area**: Tables — Advanced Features (Soft Delete, Computed Columns, Hooks, PostgreSQL objects)
> **Schema**: `src/domain/models/app/tables/index.ts`, `src/domain/models/app/postgres/index.ts`

---

## US-TABLES-TABLE-ADVANCED: Advanced Table Configuration

**As a** developer,
**I want to** configure constraints, foreign keys, indexes, record locks, permission overrides, view permissions, and, on PostgreSQL, extensions, column types, table access methods and refreshed materialized views,
**so that** I can build robust data models with fine-grained control and use the database's own features without writing migrations by hand.

### Configuration

```yaml
tables:
  - name: orders
    fields:
      - name: status
        type: single-select
        options:
          - active
          - completed
          - cancelled
      - name: amount
        type: decimal
        required: true
      - name: customer_id
        type: integer
        required: true
      - name: priority
        type: text
    rules:
      - name: order-frozen-once-completed
        kind: lock
        when: { field: status, operator: eq, value: completed }
    constraints:
      - name: amount_positive
        check: 'amount > 0'
    foreignKeys:
      - fields: [customer_id]
        referencedTable: customers
        referencedFields: [id]
    permissions:
      read: all
      create: authenticated
      override:
        admin:
          delete: all
    views:
      # Filtering on status and sorting by created_at: the engine indexes
      # both, in that order. A table no longer declares `indexes`.
      - name: active-orders
        filters: { field: status, operator: equals, value: active }
        sorts: [{ field: created_at, direction: desc }]
        permissions:
          read: authenticated
```

On PostgreSQL, the `postgres` block declares what only that engine has, keyed by the names the tables already use, and a materialized view says when it is recomputed:

```yaml
postgres:
  extensions:
    - name: citext
    - name: hstore
      schema: extensions
  types:
    - name: ticket_priority
      kind: enum
      values: [low, normal, urgent]
    - name: positive_amount
      kind: domain
      base: numeric(12,2)
      check: VALUE > 0
  columns:
    contacts.email: citext
    tickets.priority: ticket_priority
    invoices.total: positive_amount
tables:
  - name: orders
    views:
      - id: revenue_by_customer
        name: Revenue by customer
        query: SELECT customer_id, SUM(amount) AS revenue FROM orders GROUP BY customer_id
        materialized: true
        refresh:
          schedule: '0 * * * *'
          key: [customer_id]
```

### Acceptance Criteria

| Spec ID                 | Criterion                                                                                                                                                                                                                                                                                                                                                                             | Status |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-ADVANCED-001 | Table-level constraints enforce business rules                                                                                                                                                                                                                                                                                                                                        | ✅     |
| APP-TABLES-ADVANCED-002 | Foreign keys reference fields in other tables                                                                                                                                                                                                                                                                                                                                         | ✅     |
| APP-TABLES-ADVANCED-003 | A view filtering on one field and sorting by another gives the table one index spanning both fields                                                                                                                                                                                                                                                                                   | ✅     |
| APP-TABLES-ADVANCED-004 | A rules lock refuses changing the fields of a locked record                                                                                                                                                                                                                                                                                                                           | ✅     |
| APP-TABLES-ADVANCED-006 | Permission overrides allow role-specific access                                                                                                                                                                                                                                                                                                                                       | ✅     |
| APP-TABLES-ADVANCED-007 | View permissions restrict access per view                                                                                                                                                                                                                                                                                                                                             | ✅     |
| APP-TABLES-ADVANCED-008 | A single-select field declaring `conditions` is refused, with a message naming the table `rules` lock that replaces it                                                                                                                                                                                                                                                                | ✅     |
| APP-TABLES-ADVANCED-009 | An app declaring a `postgres` block is refused by `sovrium validate` when `DATABASE_URL` names no PostgreSQL database, with a sentence saying the block needs one                                                                                                                                                                                                                     | ✅     |
| APP-TABLES-ADVANCED-010 | A start on SQLite refuses an app declaring a `postgres` block with the same sentence, before any table is created                                                                                                                                                                                                                                                                     | ✅     |
| APP-TABLES-ADVANCED-011 | Declared extensions are installed at boot: at the server's default version, at a pinned version, and in a named schema created for them                                                                                                                                                                                                                                               | ✅     |
| APP-TABLES-ADVANCED-012 | An extension the server does not provide, or a version it does not offer, is refused at boot by name, before any table is created                                                                                                                                                                                                                                                     | ✅     |
| APP-TABLES-ADVANCED-013 | `sovrium validate` refuses an extension reaching the file system, the network, other databases, an unsandboxed language, the server's own scheduler or the statements of other sessions, saying what it reaches, and refuses any other extension off the list by name                                                                                                                 | ✅     |
| APP-TABLES-ADVANCED-014 | A field whose column is a type the database provides, such as citext, vector, uuid or a range, is written and read back through the records API as text, filtered with the type's own equality, and a value the type refuses is answered 400                                                                                                                                          | ✅     |
| APP-TABLES-ADVANCED-015 | A single-select field stored in a declared enum type keeps its values through the records API, and a value appended to the enum later is added to the type                                                                                                                                                                                                                            | ✅     |
| APP-TABLES-ADVANCED-016 | A decimal field stored in a declared domain is checked by the database: a value breaking the domain's check is answered 400 and not stored                                                                                                                                                                                                                                            | ✅     |
| APP-TABLES-ADVANCED-017 | `sovrium validate` refuses a column type naming an unknown table, an unknown field, a field kind that keeps its own column, or an enum whose values differ from the field's options                                                                                                                                                                                                   | ✅     |
| APP-TABLES-ADVANCED-018 | A start refuses a column type the database does not know, naming the field and the type, before any table is created                                                                                                                                                                                                                                                                  | ✅     |
| APP-TABLES-ADVANCED-019 | `postgres.accessMethods` is refused at start, naming DATABASE_TABLE_ACCESS_METHOD, before any table is created                                                                                                                                                                                                                                                                        | ✅     |
| APP-TABLES-ADVANCED-020 | A table placed in another access method before the upgrade stays in it through a start that migrates its table, with its rows                                                                                                                                                                                                                                                         | ✅     |
| APP-TABLES-ADVANCED-021 | Removing an extension and the column type that used it converts the column back to text with its values and drops the extension the engine installed                                                                                                                                                                                                                                  | ✅     |
| APP-TABLES-ADVANCED-022 | Removing an extension that a table made outside the app still uses is refused at boot, naming both, and the extension stays installed                                                                                                                                                                                                                                                 | ✅     |
| APP-TABLES-ADVANCED-023 | An extension installed by hand before the app declared it is adopted: kept at its version, updated only to a pinned version, and never dropped when the app stops declaring it                                                                                                                                                                                                        | ✅     |
| APP-TABLES-ADVANCED-024 | A materialized view over two tables is created after both and recomputed by `sovrium refresh` for the database, and no road of the app serves it: a member who reads both tables gets the 404 of a view that does not exist                                                                                                                                                           | ✅     |
| APP-TABLES-ADVANCED-025 | A materialized view with a refresh schedule shows new rows without anyone refreshing it                                                                                                                                                                                                                                                                                               | ✅     |
| APP-TABLES-ADVANCED-026 | A materialized view naming its key gets a unique index on it and keeps its rows when a recompute would break the key, and the removed `concurrently` and `refreshOnMigration` are refused, naming what replaces each                                                                                                                                                                  | ✅     |
| APP-TABLES-ADVANCED-027 | Renaming a column a view's query reads is refused at boot, naming the view and the column, unless the query changes in the same change                                                                                                                                                                                                                                                | ✅     |
| APP-TABLES-ADVANCED-028 | A view query holding a second statement stops the start, naming the view and the position of the semicolon, and the second statement never runs, while a query ending with one semicolon is created                                                                                                                                                                                   | ✅     |
| APP-TABLES-ADVANCED-029 | On PostgreSQL, a view query whose second statement follows a carriage return, an array holding a quote, a dollar sign after a non-ASCII letter or a string continued on the next line stops the start, naming the view and what to write instead, and the second statement never runs, while an ordinary query written on Windows with a comment after its final semicolon is created | ✅     |
| APP-TABLES-ADVANCED-030 | `sovrium validate` refuses the same four view queries for a PostgreSQL database with the sentence the start gives, refuses a carriage return no line feed follows for SQLite too, and accepts the ordinary query                                                                                                                                                                      | ✅     |
| APP-TABLES-ADVANCED-031 | A check constraint calling a function outside the formula language is refused by `sovrium validate` and by the start, naming the constraint, and so is the condition of a unique rule calling one, naming the rule's condition                                                                                                                                                        | ✅     |
| APP-TABLES-ADVANCED-032 | A domain check calling a function outside the formula language is refused by `sovrium validate` and by the start, naming the domain, while a check comparing VALUE with the formula's operators creates the domain                                                                                                                                                                    | ✅     |
| APP-TABLES-ADVANCED-033 | `sovrium validate` with no DATABASE_URL reads a view query with PostgreSQL's rules when the app declares a postgres block, and warns, naming the view, when only a PostgreSQL start would refuse the query of an app without one                                                                                                                                                      | ✅     |
| APP-TABLES-ADVANCED-034 | On SQLite, a view query holding a parameter is refused by `sovrium validate` and by the start with a sentence naming the view and the parameter                                                                                                                                                                                                                                       | ✅     |
| APP-TABLES-ADVANCED-035 | A unique rule whose condition calls a function outside the formula language is refused at `sovrium start` and at `sovrium build` with the sentence `sovrium validate` gives, naming the condition, and nothing is started or built                                                                                                                                                    | ✅     |
| APP-TABLES-ADVANCED-036 | A database migrated before the upgrade, holding a check constraint the new rules refuse, is left as it was by the start that refuses it: its rows, its constraint and its migration history                                                                                                                                                                                           | ✅     |
| APP-TABLES-ADVANCED-037 | A materialized view that names its key is recomputed in place, without blocking its readers, while a view without a key is rebuilt                                                                                                                                                                                                                                                    | ✅     |
| APP-TABLES-ADVANCED-038 | `DATABASE_TABLE_ACCESS_METHOD` places every table the engine creates in that method, and a table created before keeps the method it has                                                                                                                                                                                                                                               | ✅     |
| APP-TABLES-ADVANCED-039 | A `DATABASE_TABLE_ACCESS_METHOD` the server does not provide is refused at boot, naming the variable and the method, before any table is created                                                                                                                                                                                                                                      | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/tables/index.ts`
- **Record locks**: `src/domain/models/app/tables/rules-lock.ts`, which replaced the single-select `conditions` key (DEC-1045)
- **PostgreSQL objects**: `src/domain/models/app/postgres/postgres.ts` (DEC-1544, after DEC-1346); materialized-view refresh: `src/domain/models/app/tables/views/refresh.ts`
- **Specs**: `specs/tables/table-advanced.spec.ts`
- **Database functions**: declared in `postgres.functions` and called over HTTP, in their own story, [`table-advanced/database-functions.md`](table-advanced/database-functions.md) (`US-TABLES-TABLE-ADVANCED-DATABASE-FUNCTIONS`)
- **Inspiration**: Supabase's database extensions, enumerated types, table access methods (OrioleDB) and materialized views; PostgreSQL's own `CREATE EXTENSION`, `CREATE DOMAIN`, `ALTER TABLE … SET ACCESS METHOD` and `REFRESH MATERIALIZED VIEW CONCURRENTLY`

---

## Coverage Summary

| User Story               | Title                        | Spec Count | Status   |
| ------------------------ | ---------------------------- | ---------- | -------- |
| US-TABLES-TABLE-ADVANCED | Advanced Table Configuration | 27         | Complete |
| **Total**                |                              | **27**     |          |
