# Field Types

> **Feature Area**: Tables - Field Types
> **Schema**: `src/domain/models/app/tables/`
> **E2E Specs**: `specs/tables/field-types/`

---

## Overview

Sovrium supports 45+ field types for building data-rich applications. Each field type maps to appropriate PostgreSQL column types with validation, constraints, and indexing support.

## Field Types by Category

### Text Fields

| Field Type       | User Story                                      | Description                                  |
| ---------------- | ----------------------------------------------- | -------------------------------------------- |
| Single-Line Text | [single-line-text.md](text/single-line-text.md) | Short text data (names, titles, SKUs)        |
| Long Text        | [long-text.md](text/long-text.md)               | Unlimited text content (descriptions, notes) |
| Rich Text        | [rich-text.md](text/rich-text.md)               | Formatted content (HTML/Markdown)            |
| Long Text Search | [long-text-search.md](long-text-search.md)      | Indexed word search on a `long-text` field   |

### Number Fields

| Field Type | User Story                            | Description                                   |
| ---------- | ------------------------------------- | --------------------------------------------- |
| Integer    | [integer.md](number/integer.md)       | Whole numbers (counts, quantities)            |
| Decimal    | [decimal.md](number/decimal.md)       | Precise numeric values (prices, measurements) |
| Percentage | [percentage.md](number/percentage.md) | Ratio values (completion rates, discounts)    |
| Currency   | [currency.md](number/currency.md)     | Monetary values with currency codes           |

### Date & Time Fields

| Field Type | User Story                          | Description                                 |
| ---------- | ----------------------------------- | ------------------------------------------- |
| DateTime   | [datetime.md](datetime/datetime.md) | Timestamps (events, deadlines)              |
| Date       | [date.md](datetime/date.md)         | Date-only values (birthdays, due dates)     |
| Time       | [time.md](datetime/time.md)         | Time-only values (schedules, opening hours) |
| Duration   | [duration.md](datetime/duration.md) | Time intervals (task durations)             |

### Selection Fields

| Field Type    | User Story                                     | Description                        |
| ------------- | ---------------------------------------------- | ---------------------------------- |
| Single-Select | [single-select.md](selection/single-select.md) | Choose one value from a list       |
| Multi-Select  | [multi-select.md](selection/multi-select.md)   | Choose multiple values from a list |
| Checkbox      | [checkbox.md](selection/checkbox.md)           | Boolean yes/no values              |
| Status        | [status.md](selection/status.md)               | Workflow state tracking            |

### Special Fields

| Field Type   | User Story                                 | Description                    |
| ------------ | ------------------------------------------ | ------------------------------ |
| Email        | [email.md](special/email.md)               | Validated email addresses      |
| URL          | [url.md](special/url.md)                   | Validated web addresses        |
| Phone Number | [phone-number.md](special/phone-number.md) | Contact phone numbers          |
| Rating       | [rating.md](special/rating.md)             | Star ratings and scores        |
| Progress     | [progress.md](special/progress.md)         | Completion tracking (0-100%)   |
| Color        | [color.md](special/color.md)               | Hex color values               |
| Barcode      | [barcode.md](special/barcode.md)           | Product codes (UPC, EAN, etc.) |

### System Fields

| Field Type                 | User Story                                                            | Description                         |
| -------------------------- | --------------------------------------------------------------------- | ----------------------------------- |
| Created At                 | [created-at.md](system/created-at.md)                                 | Automatic creation timestamps       |
| Updated At                 | [updated-at.md](system/updated-at.md)                                 | Automatic modification timestamps   |
| Deleted At                 | [deleted-at.md](system/deleted-at.md)                                 | Soft delete timestamps              |
| Created By                 | [created-by.md](system/created-by.md)                                 | Record creator tracking             |
| Updated By                 | [updated-by.md](system/updated-by.md)                                 | Last modifier tracking              |
| Deleted By                 | [deleted-by.md](system/deleted-by.md)                                 | Deletion audit trail                |
| Autonumber                 | [autonumber.md](system/autonumber.md)                                 | Auto-incrementing reference numbers |
| Special Fields in Formulas | [special-fields-in-formulas.md](system/special-fields-in-formulas.md) | System field references in formulas |

### Advanced Fields

| Field Type   | User Story                                  | Description                                |
| ------------ | ------------------------------------------- | ------------------------------------------ |
| Formula      | [index.md](advanced/formula/index.md)       | Computed values (125 specs)                |
| JSON         | [json.md](advanced/json.md)                 | Flexible structured data                   |
| Array        | [array.md](advanced/array.md)               | Lists of typed values                      |
| Geolocation  | [geolocation.md](advanced/geolocation.md)   | Geographic coordinates                     |
| User         | [user.md](advanced/user.md)                 | User references and assignments            |
| Button       | [button.md](advanced/button.md)             | Interactive action triggers                |
| Relationship | [relationship.md](advanced/relationship.md) | Record links between tables                |
| Count        | [count.md](advanced/count.md)               | Related record aggregation                 |
| Lookup       | [lookup.md](advanced/lookup.md)             | Values from related records                |
| Rollup       | [rollup.md](advanced/rollup.md)             | Aggregated related values (SUM, AVG, etc.) |

### AI Fields

| Field Type    | User Story                              | Description                                 |
| ------------- | --------------------------------------- | ------------------------------------------- |
| AI Summary    | [ai-summary.md](ai/ai-summary.md)       | Summarizes content from source fields       |
| AI Categorize | [ai-categorize.md](ai/ai-categorize.md) | Classifies into one category from a list    |
| AI Tag        | [ai-tag.md](ai/ai-tag.md)               | Multi-label classification into tags        |
| AI Extract    | [ai-extract.md](ai/ai-extract.md)       | Extracts structured JSON from text          |
| AI Generate   | [ai-generate.md](ai/ai-generate.md)     | Free-form text generation from prompt       |
| AI Translate  | [ai-translate.md](ai/ai-translate.md)   | Translates field content to target language |
| AI Sentiment  | [ai-sentiment.md](ai/ai-sentiment.md)   | Analyzes sentiment of text content          |

### Attachment Fields

| Field Type           | User Story                                                    | Description               |
| -------------------- | ------------------------------------------------------------- | ------------------------- |
| Single Attachment    | [single-attachment.md](attachment/single-attachment.md)       | One file per record       |
| Multiple Attachments | [multiple-attachments.md](attachment/multiple-attachments.md) | Multiple files per record |

### Common Field Properties

| Property    | User Story                              | Description                                                |
| ----------- | --------------------------------------- | ---------------------------------------------------------- |
| Required    | [required.md](common/required.md)       | NOT NULL constraint enforcement                            |
| Indexed     | [indexed.md](common/indexed.md)         | Query performance optimization                             |
| Unique      | [unique.md](common/unique.md)           | Duplicate value prevention                                 |
| Label       | [label.md](common/label.md)             | External display name shown to end users instead of `name` |
| Description | [description.md](common/description.md) | Author-written guidance rendered beside the field          |

### Cross-Cutting Concerns

| Topic             | User Story                                                 | Description                          |
| ----------------- | ---------------------------------------------------------- | ------------------------------------ |
| Timezone Handling | [timezone-handling.md](cross-cutting/timezone-handling.md) | Correct timezone storage and display |

---

## Regression Tests

| Spec ID                                   | Workflow                                                  | Status |
| ----------------------------------------- | --------------------------------------------------------- | ------ |
| `APP-TABLES-FIELD-TYPES-REGRESSION`       | Developer creates table with all field types              | `[ ]`  |
| `APP-TABLES-FIELD-CONSTRAINTS-REGRESSION` | Developer applies constraints (required, unique, indexed) | `[ ]`  |
| `APP-TABLES-FIELD-SYSTEM-REGRESSION`      | System fields auto-populate on CRUD operations            | `[ ]`  |

---

## Coverage Summary

| User Story                                            | Title                    | Spec Count               | Status      |
| ----------------------------------------------------- | ------------------------ | ------------------------ | ----------- |
| US-TABLES-FIELD-TYPES-TEXT-SINGLE-LINE-TEXT           | Single-Line Text Fields  | 19                       | Complete    |
| US-TABLES-FIELD-TYPES-TEXT-LONG-TEXT                  | Long Text Fields         | 5                        | Complete    |
| US-TABLES-FIELD-TYPES-TEXT-RICH-TEXT                  | Rich Text Fields         | 5                        | Complete    |
| US-TABLES-FIELD-TYPES-NUMBER-INTEGER                  | Integer Fields           | 5                        | Complete    |
| US-TABLES-FIELD-TYPES-NUMBER-DECIMAL                  | Decimal Fields           | 5                        | Complete    |
| US-TABLES-FIELD-TYPES-NUMBER-PERCENTAGE               | Percentage Fields        | 5                        | Complete    |
| US-TABLES-FIELD-TYPES-NUMBER-CURRENCY                 | Currency Fields          | 5                        | Complete    |
| US-TABLES-FIELD-TYPES-DATETIME-DATETIME               | DateTime Fields          | 5                        | Complete    |
| US-TABLES-FIELD-TYPES-DATETIME-DATE                   | Date Fields              | 5                        | Complete    |
| US-TABLES-FIELD-TYPES-DATETIME-TIME                   | Time Fields              | 5                        | Complete    |
| US-TABLES-FIELD-TYPES-DATETIME-DURATION               | Duration Fields          | 5                        | Complete    |
| US-TABLES-FIELD-TYPES-SELECTION-SINGLE-SELECT         | Single-Select Fields     | 5                        | Complete    |
| US-TABLES-FIELD-TYPES-SELECTION-MULTI-SELECT          | Multi-Select Fields      | 5                        | Complete    |
| US-TABLES-FIELD-TYPES-SELECTION-CHECKBOX              | Checkbox Fields          | 5                        | Complete    |
| US-TABLES-FIELD-TYPES-SELECTION-STATUS                | Status Fields            | 5                        | Complete    |
| US-TABLES-FIELD-TYPES-SPECIAL-EMAIL                   | Email Fields             | 5                        | Complete    |
| US-TABLES-FIELD-TYPES-SPECIAL-URL                     | URL Fields               | 5                        | Complete    |
| US-TABLES-FIELD-TYPES-SPECIAL-PHONE-NUMBER            | Phone Number Fields      | 5                        | Complete    |
| US-TABLES-FIELD-TYPES-SPECIAL-RATING                  | Rating Fields            | 5                        | Complete    |
| US-TABLES-FIELD-TYPES-SPECIAL-PROGRESS                | Progress Fields          | 5                        | Complete    |
| US-TABLES-FIELD-TYPES-SPECIAL-COLOR                   | Color Fields             | 5                        | Complete    |
| US-TABLES-FIELD-TYPES-SPECIAL-BARCODE                 | Barcode Fields           | 5                        | Complete    |
| US-TABLES-FIELD-TYPES-SYSTEM-CREATED-AT               | Created At Fields        | 5                        | Complete    |
| US-TABLES-FIELD-TYPES-SYSTEM-UPDATED-AT               | Updated At Fields        | 5                        | Complete    |
| US-TABLES-FIELD-TYPES-SYSTEM-DELETED-AT               | Deleted At Fields        | 5                        | Complete    |
| US-TABLES-FIELD-TYPES-SYSTEM-CREATED-BY               | Created By Fields        | 5                        | Complete    |
| US-TABLES-FIELD-TYPES-SYSTEM-UPDATED-BY               | Updated By Fields        | 5                        | Complete    |
| US-TABLES-FIELD-TYPES-SYSTEM-DELETED-BY               | Deleted By Fields        | 5                        | Complete    |
| US-TABLES-FIELD-TYPES-SYSTEM-AUTONUMBER               | Autonumber Fields        | 5                        | Complete    |
| US-TABLES-FIELD-TYPES-ADVANCED-FORMULA                | Formula Fields           | 125                      | Complete    |
| US-TABLES-FIELD-TYPES-ADVANCED-JSON                   | JSON Fields              | 5                        | Complete    |
| US-TABLES-FIELD-TYPES-ADVANCED-ARRAY                  | Array Fields             | 5                        | Complete    |
| US-TABLES-FIELD-TYPES-ADVANCED-GEOLOCATION            | Geolocation Fields       | 5                        | Complete    |
| US-TABLES-FIELD-TYPES-ADVANCED-USER                   | User Fields              | 5                        | Complete    |
| US-TABLES-FIELD-TYPES-ADVANCED-BUTTON                 | Button Fields            | 5                        | Complete    |
| US-TABLES-FIELD-TYPES-AI-AI-CROSS-CUTTING             | AI Fields Cross-Cutting  | 8                        | `[ ]`       |
| US-TABLES-FIELD-TYPES-AI-AI-SUMMARY                   | AI Summary Fields        | 13                       | `[ ]`       |
| US-TABLES-FIELD-TYPES-AI-AI-CATEGORIZE                | AI Categorize Fields     | 13                       | `[ ]`       |
| US-TABLES-FIELD-TYPES-AI-AI-TAG                       | AI Tag Fields            | 14                       | `[ ]`       |
| US-TABLES-FIELD-TYPES-AI-AI-EXTRACT                   | AI Extract Fields        | 14                       | `[ ]`       |
| US-TABLES-FIELD-TYPES-AI-AI-GENERATE                  | AI Generate Fields       | 13                       | `[ ]`       |
| US-TABLES-FIELD-TYPES-AI-AI-TRANSLATE                 | AI Translate Fields      | 12                       | `[ ]`       |
| US-TABLES-FIELD-TYPES-AI-AI-SENTIMENT                 | AI Sentiment Fields      | 13                       | `[ ]`       |
| US-TABLES-FIELD-TYPES-ATTACHMENT-SINGLE-ATTACHMENT    | Single Attachment Fields | 5                        | Complete    |
| US-TABLES-FIELD-TYPES-ATTACHMENT-MULTIPLE-ATTACHMENTS | Multiple Attachments     | 5                        | Complete    |
| US-TABLES-FIELD-TYPES-COMMON-REQUIRED                 | Required Property        | 4                        | Complete    |
| US-TABLES-FIELD-TYPES-COMMON-INDEXED                  | Indexed Property         | 5                        | Complete    |
| US-TABLES-FIELD-TYPES-COMMON-UNIQUE                   | Unique Property          | 5                        | Complete    |
| US-TABLES-FIELD-TYPES-COMMON-LABEL                    | Label Property           | 4                        | Not Started |
| US-TABLES-FIELD-TYPES-COMMON-DESCRIPTION              | Description Property     | 5                        | Not Started |
| US-TABLES-FIELD-TYPES-CROSS-CUTTING-TIMEZONE-HANDLING | Timezone Handling        | 10                       | Complete    |
| **Total**                                             |                          | **~430 + 11 regression** |             |
