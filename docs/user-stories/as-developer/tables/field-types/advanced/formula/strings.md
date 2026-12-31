# Formula Fields — String Functions

> **Feature Area**: Tables - Field Types - Formula
> **Schema**: `src/domain/models/app/tables/`

---

## US-TABLES-FIELD-TYPES-ADVANCED-FORMULA-STRINGS: String Functions

**As a** developer,
**I want to** use string manipulation functions in formula fields,
**so that** I can transform, extract, and format text data.

### Acceptance Criteria

| Spec ID                            | Criterion                                                                                                                                                    | Status |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-TABLES-FIELD-TYPES-FORMULA-027 | Concatenates text with double-pipe operator                                                                                                                  | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-028 | Extracts left characters with LEFT function                                                                                                                  | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-029 | Extracts right characters with RIGHT function                                                                                                                | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-030 | Extracts substring with SUBSTR function                                                                                                                      | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-031 | Computes string length with LENGTH function                                                                                                                  | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-032 | Converts to lowercase with LOWER function                                                                                                                    | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-033 | Converts to uppercase with UPPER function                                                                                                                    | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-034 | Removes whitespace with TRIM function                                                                                                                        | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-035 | Finds substring position with STRPOS function                                                                                                                | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-036 | Returns null for not found with NULLIF pattern                                                                                                               | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-037 | Replaces substring with OVERLAY function                                                                                                                     | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-038 | Substitutes all occurrences with REPLACE function                                                                                                            | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-039 | Repeats text with REPEAT function                                                                                                                            | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-040 | Converts to text with CASE expression for T                                                                                                                  | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-041 | Splits text into array with STRING_TO_ARRAY                                                                                                                  | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-042 | Converts ASCII code to character with CHR                                                                                                                    | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-043 | Converts character to ASCII code with ASCII                                                                                                                  | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-044 | Encodes to base64 with ENCODE function                                                                                                                       | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-045 | Decodes from base64 with DECODE function                                                                                                                     | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-046 | URL encodes with custom expression                                                                                                                           | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-199 | A text literal holding a lone bracket, such as `' ()'` or `'('`, concatenates on either side of a field, on SQLite and PostgreSQL                            | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-207 | strpos finds a 1-based character position on SQLite as on PostgreSQL, 0 when absent and blank when either text is blank                                      | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-208 | chr turns a code point into its character on SQLite as on PostgreSQL, the same result on both, blank when the code is blank                                  | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-214 | LPAD pads a text on the left to a length on SQLite as on PostgreSQL, cuts a longer text to that length, counts characters and gives a blank for a blank text | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-215 | initcap, string_to_array and array_to_string refuse the boot on SQLite, naming the function and the engine                                                   | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/tables/`
- **E2E Spec**: `specs/tables/field-types/advanced/formula/`
