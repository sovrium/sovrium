# Clipboard Operations

> **Feature Area**: Data Entry & Transfer
> **E2E Specs**: `specs/pages/interactivity/clipboard-operations/`
> **API Routes**: `POST /api/tables/:tableId/records/batch`, `GET /api/tables/:tableId/records`

---

## Overview

Sovrium supports clipboard-based data transfer between the application and external spreadsheets (Excel, Google Sheets, LibreOffice). Users can paste tab-separated values (TSV) into a table to bulk-create records, and copy selected rows or individual cells back to TSV for pasting into external tools. A paste preview dialog with column mapping ensures data alignment before committing, and type mismatches are highlighted for correction.

---

## US-PAGES-INTERACTIVITY-CLIPBOARD-OPERATIONS-001: Paste Rows from Spreadsheet

**As a** end user,
**I want to** paste tab-separated data from Excel/Google Sheets into a table,
**so that** I can quickly input data without going through a CSV import workflow.

### Acceptance Criteria

| Spec ID                        | Criterion                                                                                                                                                                            | Status |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-CLIPBOARD-001              | GIVEN a focused table, WHEN I press Ctrl+V with TSV data in the clipboard, THEN a paste preview dialog opens showing parsed rows with column mapping dropdowns                       | ✅     |
| APP-CLIPBOARD-002              | GIVEN the paste preview dialog, WHEN column headers in the TSV data match table field names, THEN the column mappings are auto-populated with the matching fields                    | ✅     |
| APP-CLIPBOARD-003              | GIVEN a paste preview with valid column mapping, WHEN I click "Paste", THEN records are created via the batch records API and the dialog closes                                      | ✅     |
| APP-CLIPBOARD-004              | GIVEN pasted data with type mismatches (e.g. text in a number field), WHEN the preview renders, THEN the mismatched cells are highlighted in red with a tooltip explaining the error | ✅     |
| APP-CLIPBOARD-005              | GIVEN a paste of 100+ rows, WHEN record creation completes, THEN a toast shows "N records created" with an Undo option that deletes the batch                                        | ✅     |
| APP-CLIPBOARD-PASTE-REGRESSION | User can complete full paste-from-spreadsheet workflow                                                                                                                               | ✅     |

### Implementation References

> **Note**: This feature is built-in native behavior — no configuration required.

---

## US-PAGES-INTERACTIVITY-CLIPBOARD-OPERATIONS-002: Copy Rows to Clipboard

**As a** end user,
**I want to** select rows and copy them as tab-separated values to my clipboard,
**so that** I can paste the data into Excel, Google Sheets, or other spreadsheet tools.

### Acceptance Criteria

| Spec ID                       | Criterion                                                                                                                                                   | Status |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-CLIPBOARD-006             | GIVEN selected rows in a table, WHEN I press Ctrl+C, THEN visible column values are copied as TSV to the system clipboard including a header row            | ✅     |
| APP-CLIPBOARD-007             | GIVEN no rows selected but a cell focused, WHEN I press Ctrl+C, THEN just the focused cell value is copied as plain text                                    | ✅     |
| APP-CLIPBOARD-008             | GIVEN TSV data copied from a table, WHEN I paste it into Excel or Google Sheets, THEN each field maps to the correct spreadsheet column with proper headers | ✅     |
| APP-CLIPBOARD-COPY-REGRESSION | User can complete full copy-to-clipboard workflow                                                                                                           | ✅     |

### Implementation References

> **Note**: This feature is built-in native behavior — no configuration required.

---

## US-PAGES-INTERACTIVITY-CLIPBOARD-OPERATIONS-003: Paste Preview Mapping

**As a** end user,
**I want to** see a preview of pasted data with column mapping before committing,
**so that** I can verify data alignment and exclude columns I don't want to import.

### Acceptance Criteria

| Spec ID                          | Criterion                                                                                                                                                   | Status |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-CLIPBOARD-009                | GIVEN TSV data pasted, WHEN the preview dialog renders, THEN it shows a table with the first 10 rows and a column mapping dropdown for each detected column | ✅     |
| APP-CLIPBOARD-010                | GIVEN a column mapping dropdown, WHEN I change the target field, THEN the preview updates to show how values would land in the newly selected field         | ✅     |
| APP-CLIPBOARD-011                | GIVEN a column that should be skipped, WHEN I select "Skip this column" in the mapping dropdown, THEN that column is excluded from the import               | ✅     |
| APP-CLIPBOARD-012                | GIVEN the paste preview dialog, WHEN I click "Cancel", THEN no records are created and the dialog closes without side effects                               | ✅     |
| APP-CLIPBOARD-PREVIEW-REGRESSION | User can complete full paste preview and mapping workflow                                                                                                   | ✅     |

### Implementation References

> **Note**: This feature is built-in native behavior — no configuration required.

---

## Coverage Summary

| User Story                                      | Title                       | Spec Count | Status |
| ----------------------------------------------- | --------------------------- | ---------- | ------ |
| US-PAGES-INTERACTIVITY-CLIPBOARD-OPERATIONS-001 | Paste Rows from Spreadsheet | 6          | [x]    |
| US-PAGES-INTERACTIVITY-CLIPBOARD-OPERATIONS-002 | Copy Rows to Clipboard      | 4          | [x]    |
| US-PAGES-INTERACTIVITY-CLIPBOARD-OPERATIONS-003 | Paste Preview and Mapping   | 5          | [x]    |
| **Total**                                       |                             | **15**     |        |
