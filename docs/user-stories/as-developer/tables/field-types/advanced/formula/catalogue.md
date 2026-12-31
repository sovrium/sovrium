# Formula Fields — The Function Catalogue

> **Feature Area**: Tables - Field Types - Formula
> **Schema**: `src/domain/models/app/tables/fields/field-types/advanced/formula-field.ts`

---

## US-TABLES-FIELD-TYPES-ADVANCED-FORMULA-CATALOGUE: The functions of the table tools, on both engines

**As a** developer,
**I want to** call the functions the formula references of the table tools list, under their own names,
**so that** a formula from Airtable, Baserow, Jotform Tables, Zapier Tables or Notion computes in my app, on SQLite as on PostgreSQL, with the same result.

Each function is one entry of the catalogue, read in any letter case and under every tool's spelling: logical and type checks, text, numbers, dates, lists, regular expressions, the record's own id and times, a user's display name and what an attachment field stores. Rounding goes half away from zero, positions count characters, month arithmetic stops at the month's last day, and every date is read in UTC, on both engines.

### Acceptance Criteria

| Spec ID                                             | Criterion                                                                                                                 | Status |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-FIELD-TYPES-FORMULA-247                  | The text functions of Airtable and Jotform compute the same on both engines                                               | ⏳     |
| APP-TABLES-FIELD-TYPES-FORMULA-248                  | The text functions of Notion, Baserow and Zapier compute the same on both engines                                         | ⏳     |
| APP-TABLES-FIELD-TYPES-FORMULA-249                  | The logical functions and type checks compute the same on both engines, a blank argument making a check false             | ⏳     |
| APP-TABLES-FIELD-TYPES-FORMULA-250                  | Rounding goes half away from zero, and the spreadsheet number functions compute the same on both engines                  | ⏳     |
| APP-TABLES-FIELD-TYPES-FORMULA-251                  | The number functions of Notion, Baserow and Zapier compute the same on both engines                                       | ⏳     |
| APP-TABLES-FIELD-TYPES-FORMULA-252                  | The date functions of Airtable and Jotform compute the same on both engines, month arithmetic clamping to the month’s end | ⏳     |
| APP-TABLES-FIELD-TYPES-FORMULA-253                  | The date functions of Notion, Baserow and Zapier compute the same on both engines                                         | ⏳     |
| APP-TABLES-FIELD-TYPES-FORMULA-254                  | The list functions read a multi-select and a split text the same on both engines                                          | ⏳     |
| APP-TABLES-FIELD-TYPES-FORMULA-255                  | The regular-expression functions of every tool mean the same pattern on both engines                                      | ⏳     |
| APP-TABLES-FIELD-TYPES-FORMULA-256                  | RECORD_ID, CREATED_TIME and LAST_MODIFIED_TIME read the record on both engines, under every tool’s spelling               | ⏳     |
| APP-TABLES-FIELD-TYPES-FORMULA-257                  | Every tool’s spelling of a function, in any letter case, is the same function                                             | ⏳     |
| APP-TABLES-FIELD-TYPES-FORMULA-258                  | NAME reads a user field’s display name and the attachment functions read what an attachment field stores, on both engines | ⏳     |
| APP-TABLES-FIELD-TYPES-FORMULA-CATALOGUE-REGRESSION | A developer computes the catalogue’s families on both engines                                                             | ⏳     |

### Implementation References

- **Schema**: `src/domain/models/app/tables/fields/field-types/advanced/formula-field.ts`
- **E2E Spec**: `specs/tables/field-types/advanced/formula/catalogue.spec.ts`
- **Decision**: DEC-1536, Amendment A2 point 5 (the catalogue table, with each entry's aliases and rules)
