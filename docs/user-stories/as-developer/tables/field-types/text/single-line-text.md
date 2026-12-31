# Single-Line Text Fields

> **Feature Area**: Tables - Field Types - Single-Line Text
> **Schema**: `src/domain/models/app/tables/`

---

## US-TABLES-FIELD-TYPES-TEXT-SINGLE-LINE-TEXT: Single-Line Text Fields

**As a** developer,
**I want to** define single-line text fields for short text data,
**so that** I can store names, titles, and short descriptions.

### Configuration

```yaml
tables:
  - id: 1
    name: products
    fields:
      - id: 1
        name: title
        type: single-line-text
        required: true
      - id: 2
        name: sku
        type: single-line-text
        unique: true
```

### Acceptance Criteria

| Spec ID                                      | Criterion                                                                                                                                                                        | Status |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-FIELD-SINGLE-LINE-TEXT-001        | Creates a PostgreSQL VARCHAR(255) column                                                                                                                                         | ✅     |
| APP-TABLES-FIELD-SINGLE-LINE-TEXT-002        | Rejects duplicate values with a UNIQUE constraint                                                                                                                                | ✅     |
| APP-TABLES-FIELD-SINGLE-LINE-TEXT-003        | Rejects NULL values with a NOT NULL constraint                                                                                                                                   | ✅     |
| APP-TABLES-FIELD-SINGLE-LINE-TEXT-004        | A text field a view looks records up by gets a btree index for fast text lookups                                                                                                 | ✅     |
| APP-TABLES-FIELD-SINGLE-LINE-TEXT-005        | Applies the DEFAULT value when a row is inserted without a value                                                                                                                 | ✅     |
| APP-TABLES-FIELD-SINGLE-LINE-TEXT-006        | Stores and retrieves unicode text correctly (emoji, non-Latin scripts, currency symbols)                                                                                         | ✅     |
| APP-TABLES-FIELD-SINGLE-LINE-TEXT-007        | Rejects text exceeding the VARCHAR(255) limit, accepting exactly 255 characters                                                                                                  | ✅     |
| APP-TABLES-FIELD-SINGLE-LINE-TEXT-008        | Round-trips quotes, backslashes and SQL-like text verbatim through a quoted literal (hand-escaped statements, NOT an injection test; see `US-SECURITY-SQL-INJECTION-RECORD-API`) | ✅     |
| APP-TABLES-FIELD-SINGLE-LINE-TEXT-009        | Handles a 1000-row bulk insert efficiently without errors                                                                                                                        | ✅     |
| APP-TABLES-FIELD-SINGLE-LINE-TEXT-010        | A record is looked up through the index the engine builds for a view, on a table of 10,000 records                                                                               | ✅     |
| APP-TABLES-FIELD-SINGLE-LINE-TEXT-011        | Executes LIKE/ILIKE text search and returns matching records, including case-insensitive, prefix and suffix matches                                                              | ✅     |
| APP-TABLES-FIELD-SINGLE-LINE-TEXT-012        | Prevents duplicate insertion with the UNIQUE constraint (the inserts are sequential, not concurrent)                                                                             | ✅     |
| APP-TABLES-FIELD-SINGLE-LINE-TEXT-013        | Replaces the stored value on UPDATE, leaving no row at the old value (a single sequential UPDATE; no row-level locking is actually exercised)                                    | ✅     |
| APP-TABLES-FIELD-SINGLE-LINE-TEXT-014        | Inserts 1000 unique values in one statement without duplicates or loss (one set-returning INSERT; the writes are not actually concurrent)                                        | ✅     |
| APP-TABLES-FIELD-SINGLE-LINE-TEXT-015        | Stores an empty string as distinct from NULL                                                                                                                                     | ✅     |
| APP-TABLES-FIELD-SINGLE-LINE-TEXT-016        | Preserves leading and trailing whitespace without trimming                                                                                                                       | ✅     |
| APP-TABLES-FIELD-SINGLE-LINE-TEXT-017        | Accepts both boundary values correctly - 1 character and 255 characters                                                                                                          | ✅     |
| APP-TABLES-FIELD-SINGLE-LINE-TEXT-018        | Accepts an empty string as a valid non-NULL value in a required field                                                                                                            | ✅     |
| APP-TABLES-FIELD-SINGLE-LINE-TEXT-019        | Stores control characters (tab, newline, carriage return) without interpretation                                                                                                 | ✅     |
| APP-TABLES-FIELD-SINGLE-LINE-TEXT-REGRESSION | User can complete full single-line text workflow                                                                                                                                 | ✅     |

### Implementation References
