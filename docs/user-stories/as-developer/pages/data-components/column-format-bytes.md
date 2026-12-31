# Column Format Bytes

> **Feature Area**: Pages - Display Formats
> **Schema**: `src/domain/models/app/pages/components/component-types/data/table/columns.ts#ColumnFormatSchema`, `src/domain/models/app/pages/components/component-types/display/record-field.ts#format`
> **E2E Specs**: `specs/pages/data-components/column-format-bytes.spec.ts`

---

## Overview

A file size reads as a file size wherever a page shows it. The nearest other column format, `compact`, is SI decimal — `11.5K` against the binary `11 KB` for the same number: a different unit, not a different rounding.

- `bytes` is part of `ColumnFormatSchema`, rendering through the same `formatByteCount` a KPI tile spends, so one number cannot print two ways on one page.
- `record-field` takes a `format`, typed as the SAME `ColumnFormatSchema` rather than a second, narrower vocabulary of its own. `record-field` is how a value reaches a row template, a card, or a detail panel : everywhere a grid is not.

**Competitive context**: Airtable, Notion and Retool all format a numeric column by a declared display type rather than by a per-cell expression. None of them separates "the column vocabulary" from "the single-value vocabulary", and neither does this: the two spellings share one literal set so that a size in a grid and the same size in a card cannot disagree.

---

## US-PAGES-DATA-COMPONENTS-COLUMN-FORMAT-BYTES: Byte-size display format

**As a** developer,
**I want to** declare `format: bytes` on a table column or on a `record-field`,
**so that** a stored byte count renders as a human-readable size wherever it appears and in the language of the page that shows it, without a literal figure typed into the config beside it.

### Configuration

```yaml
tables:
  - name: documents
    fields:
      - name: title
        type: single-line-text
      - name: size_bytes
        type: integer
pages:
  - name: documents
    path: /documents
    meta:
      lang: en-US
      title: Documents
      description: Stored documents
    components:
      # In a grid: the column declares the format
      - type: table
        dataSource:
          table: documents
        columns:
          - field: title
          - field: size_bytes
            label: Size
            format: bytes

      # In a row template: the record-field declares the SAME format
      - type: list
        dataSource:
          table: documents
        children:
          - type: record-field
            format: bytes
            props:
              field: size_bytes
```

### Acceptance Criteria

| Spec ID                                  | Criterion                                                                                                                 | Status |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-COLUMN-FORMAT-BYTES-001        | A table column formatted as bytes prints a binary size, not the SI compact form                                           | ✅     |
| APP-PAGES-COLUMN-FORMAT-BYTES-002        | A record-field formatted as bytes prints the same string as the column, for the same number                               | ✅     |
| APP-PAGES-COLUMN-FORMAT-BYTES-003        | A format outside the vocabulary is refused at boot, on a column and on a record-field alike                               | ✅     |
| APP-PAGES-COLUMN-FORMAT-BYTES-004        | On a French page a bytes column writes `1,5 ko`, `11 ko` and `512 o`; an English page keeps `1.5 KB`, `11 KB` and `512 B` | ✅     |
| APP-PAGES-COLUMN-FORMAT-BYTES-005        | On a French page a bytes record-field prints the same French size as the column                                           | ✅     |
| APP-PAGES-COLUMN-FORMAT-BYTES-REGRESSION | User can complete the full byte-format workflow                                                                           | ✅     |

### Implementation References

- **Format literal**: `src/domain/models/app/pages/components/component-types/data/table/columns.ts` → `ColumnFormatSchema`
- **record-field format**: `src/domain/models/app/pages/components/component-types/display/record-field.ts` → `recordFieldFields.format`
- **Arithmetic**: `src/domain/kernel/format/byte-format.ts` → `formatByteCount` — a module of its own, so a KPI island does not pay for the whole format ladder to reach it
- **Dispatch**: `src/domain/models/app/tables/cell-value-format.ts` → `formatCellValue`, a TOTAL `Record<ColumnFormat, …>` so a literal added without a renderer is a type error
- **Renderers**: `src/presentation/islands/data-table/formatting.tsx` (grid cell), `src/presentation/islands/data-table/summary-format.ts` (footer total), `src/presentation/render/registry/record-field-component.tsx` (SSR), `src/presentation/islands/record-field-system-island.tsx` (self-binding)

### Implementation Notes

- **`bytes` is binary, `compact` is SI.** They are not interchangeable and the spec asserts the difference on a value where they visibly disagree (`11742` → `11 KB` vs `12K`). A test written against a size where the two agree would pass whichever format was wired up.
- **Both `record-field` binding modes format.** The server-rendered host and the `record-field-system` island render the same component; formatting one and not the other would make `format` a silent no-op on exactly one binding mode.
- **The size is written in the page language.** The figure goes through the number formatting of the page's language, so a French page writes the decimal with a comma, and the unit symbol is the language's own: English (and any language without its own entry) keeps `B`, `KB`, `MB`, `GB`, French uses the octet symbols `o`, `ko`, `Mo`, `Go`. The thresholds are the same in every language: base 1024, one decimal below ten in the unit, a whole figure at or above ten, and no trailing `.0`.
- **The format does not override the field-type dispatch.** `rich-text` and the attachment family have their own chrome and no `ColumnFormat` describes either, so a format declared on one of those is ignored rather than replacing a download link with a string.

---

## Coverage Summary

| User Story                                   | Title                    | Spec Count | Status |
| -------------------------------------------- | ------------------------ | ---------- | ------ |
| US-PAGES-DATA-COMPONENTS-COLUMN-FORMAT-BYTES | Byte-size display format | 6          | ✅     |
| **Total**                                    |                          | **6**      |        |
