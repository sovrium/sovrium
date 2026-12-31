# Formula Fields — The Language

> **Feature Area**: Tables - Field Types - Formula
> **Schema**: `src/domain/models/app/tables/fields/field-types/advanced/formula-field.ts`

---

## US-TABLES-FIELD-TYPES-ADVANCED-FORMULA-LANGUAGE: One formula language for a table

**As a** developer,
**I want to** write a table's formula the way the spreadsheet and database tools write theirs, and have it computed the same on both engines,
**so that** a formula I bring from Airtable, Baserow, Jotform, Zapier or Notion keeps its meaning, and a formula I already have keeps its values.

A formula is read into a syntax tree before anything runs: field references by name, by label in braces, through `prop("…")` or `field('…')`; text in single or double quotes; the spreadsheet operators beside the SQL forms released formulas use; the method form `x.f()`; `let`. A value that would be an error (a division by zero, a text that is no number, a result past its size) is stored as blank and the write succeeds; `ISERROR` and `IFERROR` see it, and `sovrium validate` says where it can happen. What a formula cannot use (another table, SQL beyond its own forms, a function the catalogue does not list, a cell reference, a member's address) is refused when the app loads, in a sentence naming the formula and the reason. A formula is shown only to a reader who may read every field it reads. On SQLite a formula that needs a function the engine provides is kept in an ordinary column that any SQLite client can read and copy.

### Acceptance Criteria

| Spec ID                                            | Criterion                                                                                                                                                 | Status |
| -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-FIELD-TYPES-FORMULA-218                 | The SQL forms a formula can use compute the same values on PostgreSQL                                                                                     | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-219                 | The portable functions a formula can use compute the same values on both engines                                                                          | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-220                 | A formula over a write-only field is refused at load, naming the field                                                                                    | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-221                 | Spreadsheet text, field references in braces, prop() and field(), and the & operator compute on both engines                                              | ⏳     |
| APP-TABLES-FIELD-TYPES-FORMULA-222                 | Operators bind as documented, power and prefix minus included, on both engines                                                                            | ⏳     |
| APP-TABLES-FIELD-TYPES-FORMULA-223                 | Logical words and symbols, == and <>, and the conditional operator compute on both engines                                                                | ⏳     |
| APP-TABLES-FIELD-TYPES-FORMULA-224                 | A division by zero stores blank and the write succeeds, and ISERROR and IFERROR see it, on both engines                                                   | ⏳     |
| APP-TABLES-FIELD-TYPES-FORMULA-225                 | Text that is a number counts in arithmetic, a boolean counts as 1 or 0, and any other text stores blank, on both engines                                  | ⏳     |
| APP-TABLES-FIELD-TYPES-FORMULA-226                 | Operators keep a blank blank while the aggregate functions skip blanks and & reads a blank as empty text, on both engines                                 | ⏳     |
| APP-TABLES-FIELD-TYPES-FORMULA-227                 | A function the catalogue does not list is refused at load, naming it and the nearest catalogue spelling                                                   | ⏳     |
| APP-TABLES-FIELD-TYPES-FORMULA-228                 | A call with the wrong number of arguments, or a literal of the wrong type, is refused at load with the function and what it takes                         | ⏳     |
| APP-TABLES-FIELD-TYPES-FORMULA-229                 | SQL outside the language is refused at load on both engines: a SELECT, a qualified name, a statement separator, a comment and a database function         | ⏳     |
| APP-TABLES-FIELD-TYPES-FORMULA-230                 | A formula over 8192 characters, nested over 64 levels or reading over 100 fields is refused at load, naming the limit                                     | ⏳     |
| APP-TABLES-FIELD-TYPES-FORMULA-231                 | Formulas that read each other in a circle are refused at load, naming the circle                                                                          | ⏳     |
| APP-TABLES-FIELD-TYPES-FORMULA-232                 | A result past its size limit stores blank, and a pattern a formula cannot run is refused at load                                                          | ⏳     |
| APP-TABLES-FIELD-TYPES-FORMULA-233                 | A formula over a field a reader may not read is left out for that reader, and filtering on it answers as on that field                                    | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-234                 | sovrium validate names a formula whose own grant admits readers a plain field it reads leaves it out for                                                  | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-235                 | sovrium validate gives each formula that can meet an error its notice, and none to a guarded one                                                          | ⏳     |
| APP-TABLES-FIELD-TYPES-FORMULA-236                 | On SQLite, a formula needing an engine function is kept in a plain column that an outside SQLite client reads and copies                                  | ⏳     |
| APP-TABLES-FIELD-TYPES-FORMULA-237                 | The manual says that a value another tool writes into a SQLite file stays stale until the engine writes the row again                                     | ⏳     |
| APP-TABLES-FIELD-TYPES-FORMULA-238                 | TODAY() and NOW() over plain fields hold the time of the row’s save on both engines, as CURRENT_DATE does, and validate names them                        | ⏳     |
| APP-TABLES-FIELD-TYPES-FORMULA-239                 | Dates are computed in UTC, a time zone is only an argument, and an unknown zone is refused at load                                                        | ⏳     |
| APP-TABLES-FIELD-TYPES-FORMULA-240                 | A locale is only an argument naming month and weekday names, and a locale formulas do not know is refused at load                                         | ⏳     |
| APP-TABLES-FIELD-TYPES-FORMULA-241                 | LOOKUP reads a field through a relationship of the record as a list, totals and joins it, and is left out for a reader who may not read the related table | ⏳     |
| APP-TABLES-FIELD-TYPES-FORMULA-242                 | map, filter, some, every and find read each element of a list as current, on both engines                                                                 | ⏳     |
| APP-TABLES-FIELD-TYPES-FORMULA-243                 | The method form x.f() and let name a value once and compute on both engines                                                                               | ⏳     |
| APP-TABLES-FIELD-TYPES-FORMULA-244                 | RAND and RANDBETWEEN are drawn once when a row is created and kept through every update                                                                   | ⏳     |
| APP-TABLES-FIELD-TYPES-FORMULA-245                 | ONUPDATE and LAST_MODIFIED_TIME over named fields keep their value until one of those fields changes                                                      | ⏳     |
| APP-TABLES-FIELD-TYPES-FORMULA-246                 | A cell reference, current outside a list function and EMAIL() are refused at load, each naming why                                                        | ⏳     |
| APP-TABLES-FIELD-TYPES-FORMULA-259                 | A formula naming a write-only field in double quotes is refused at load as the bare name is, naming the field                                             | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-260                 | A formula naming in double quotes a lookup of a field a reader may not read is left out for her as the bare name is                                       | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-261                 | A formula holding SELECT, or naming in double quotes what is not a field of its table, is refused at load on both engines                                 | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-262                 | A formula left out for a reader answers as its hidden input on sort, grouping, totals, export, a field list and a lookup                                  | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-263                 | sovrium validate names every formula left out for a role that reads its table, whatever the formula’s own rule                                            | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-264                 | A formula calling a function outside the formula language is refused at load on both engines, even when a field bears that name                           | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-265                 | Two formulas reading each other through double-quoted names are refused at load as a circle written bare is                                               | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-266                 | sovrium validate names a formula left out through a count, a rollup or a lookup it reads, as through a plain field                                        | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-267                 | `sovrium validate` refuses a formula that reads the clock (`CURRENT_TIME`, `age()` of one value, a cast of `'today'`), naming the field and the function  | ⏳     |
| APP-TABLES-FIELD-TYPES-FORMULA-LANGUAGE-REGRESSION | A developer gets the documented result from each form a formula can take                                                                                  | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/tables/fields/field-types/advanced/formula-field.ts`
- **E2E Spec**: `specs/tables/field-types/advanced/formula/language.spec.ts`
- **Decision**: DEC-1536, Amendment A2 (the grammar, types, catalogue, sentences), Amendment A3 (one read set, the refusal of another table) and Amendment A4 (a call outside the formula language, a circle through quoted names, the left-out notice through a related value); architecture: ADR-062
