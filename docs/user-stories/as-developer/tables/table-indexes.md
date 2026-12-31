# Table Indexes

> **Feature Area**: Tables — Index Configuration
> **Schema**: `src/domain/models/app/tables/index.ts`

---

## US-TABLES-TABLE-INDEXES: Indexes Follow How the App Reads a Table

**As a** developer,
**I want to** have each table indexed for the reads my app declares, and declare only what must be unique,
**so that** queries stay fast as tables grow without my maintaining indexes by hand.

### Configuration

```yaml
tables:
  - id: 1
    name: users
    fields:
      - id: 1
        name: email
        type: email
      - id: 2
        name: username
        type: single-line-text
      - id: 3
        name: status
        type: single-select
        options: [active, suspended]
    # Uniqueness is a rule the table declares; the index enforcing it follows.
    unique:
      - { fields: [username] }
    # A read the app declares: the engine indexes `status` then `email`
    # (sovrium_users_status_email). A table no longer declares `indexes`.
    views:
      - id: active_people
        name: Active people
        filters: { field: status, operator: equals, value: active }
        sorts: [{ field: email, direction: asc }]
```

### Acceptance Criteria

| Spec ID                       | Criterion                                                                                                                                                                                                                                                                     | Status |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-INDEXES-001        | The field a view looks a record up by is indexed, so a look-up by that value is served by it                                                                                                                                                                                  | ✅     |
| APP-TABLES-INDEXES-002        | The last name a view filters on then the first name it sorts by get one composite index, serving both look-ups                                                                                                                                                                | ✅     |
| APP-TABLES-INDEXES-003        | A second record holding the value of a field declared unique is refused, through the unique index the engine makes for it                                                                                                                                                     | ✅     |
| APP-TABLES-INDEXES-004        | Empty indexes array creates only engine-managed indexes                                                                                                                                                                                                                       | ✅     |
| APP-TABLES-INDEXES-005        | Several views each reading a different field each give it its own index, each serving its look-up                                                                                                                                                                             | ✅     |
| APP-TABLES-INDEXES-006        | Timestamp index optimizes ORDER BY and range queries                                                                                                                                                                                                                          | ✅     |
| APP-TABLES-INDEXES-007        | A unique rule with a condition holds only within each tenant and among the records meeting it, under its declared name                                                                                                                                                        | ✅     |
| APP-TABLES-INDEXES-008        | GIN index enables efficient full-text search queries                                                                                                                                                                                                                          | ✅     |
| APP-TABLES-INDEXES-009        | A unique rule naming a field the table does not have is refused, naming the rule and the field                                                                                                                                                                                | ✅     |
| APP-TABLES-INDEXES-010        | Two unique rules of one table under the same name are refused, naming the name                                                                                                                                                                                                | ✅     |
| APP-TABLES-014                | Index is created and queryable via pg_indexes                                                                                                                                                                                                                                 | ✅     |
| APP-TABLES-INDEXES-011        | A view filtering a table on one field and sorting it by another gives the table one index over the first, then the second                                                                                                                                                     | ✅     |
| APP-TABLES-INDEXES-012        | A page data source gives an index over the fields it filters on then the field it sorts by, and a record page one over the field it looks a record up by                                                                                                                      | ✅     |
| APP-TABLES-INDEXES-013        | A row rule gives an index over the field it compares, and retention one over the field it reads, `created_at` when it names none                                                                                                                                              | ✅     |
| APP-TABLES-INDEXES-014        | A field compared only by a text match, a long text, and the fields of an or group get no index                                                                                                                                                                                | ✅     |
| APP-TABLES-INDEXES-015        | A read that another index already serves gets no second index                                                                                                                                                                                                                 | ✅     |
| APP-TABLES-INDEXES-016        | The field a view groups by is indexed, and a range-filtered field when the view neither sorts nor groups                                                                                                                                                                      | ✅     |
| APP-TABLES-INDEXES-017        | A table keeps at most eight derived indexes, those serving the most reads first                                                                                                                                                                                               | ✅     |
| APP-TABLES-INDEXES-018        | An index made by hand is kept and a derived index no read needs any more is dropped, when the config changes                                                                                                                                                                  | ✅     |
| APP-TABLES-INDEXES-019        | An existing index over exactly the fields a read needs is used instead of building a second one                                                                                                                                                                               | ✅     |
| APP-TABLES-INDEXES-020        | The same composite index is derived on SQLite                                                                                                                                                                                                                                 | ✅     |
| APP-TABLES-INDEXES-021        | A table declaring `indexes` is refused, the message naming views for a read and `unique` for a unique entry                                                                                                                                                                   | ✅     |
| APP-TABLES-INDEXES-022        | On PostgreSQL the server answers before its indexes are built, and an index waiting on an open transaction is built once it ends                                                                                                                                              | ✅     |
| APP-TABLES-INDEXES-023        | On PostgreSQL, a read keeps its index under another name when a table of the app already has the name the engine would give it                                                                                                                                                | ✅     |
| APP-TABLES-INDEXES-024        | On SQLite, a read keeps its index under another name when a table of the app already has the name the engine would give it                                                                                                                                                    | ✅     |
| APP-TABLES-INDEXES-025        | On PostgreSQL, the app starts when a table it adds takes the name of an index the engine made earlier, and the read keeps its index under another name                                                                                                                        | ✅     |
| APP-TABLES-INDEXES-026        | On SQLite, the app starts when a table it adds takes the name of an index the engine made earlier, and the read keeps its index under another name                                                                                                                            | ✅     |
| APP-TABLES-INDEXES-027        | On PostgreSQL, a second server of the deployment starting while the first builds a derived index leaves that index to the first and builds the indexes of its other tables meanwhile; the table ends with the one index the first server built, never dropped and built again | ✅     |
| APP-TABLES-INDEXES-REGRESSION | User can complete full database indexes workflow                                                                                                                                                                                                                              | ✅     |

Several servers of one deployment can start together, as in a rolling start. A server leaves an index another server is building to that server, neither dropping it nor building it a second time, and goes on with its other tables; an index left unusable by a build nobody is running any more is dropped and built again.

### Implementation References

- **Schema**: `src/domain/models/app/tables/index.ts`
- **E2E Spec**: `specs/tables/table-indexes.spec.ts`

---

## Coverage Summary

| User Story              | Title                      | Spec Count            | Status   |
| ----------------------- | -------------------------- | --------------------- | -------- |
| US-TABLES-TABLE-INDEXES | Configure Database Indexes | 12                    | Complete |
| **Total**               |                            | **12 + 1 regression** |          |
