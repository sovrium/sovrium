# Column Format Duration

> **Feature Area**: Pages - Display Formats
> **Schema**: `src/domain/models/app/pages/components/component-types/data/table/columns.ts#ColumnFormatSchema`, `src/domain/models/app/pages/components/component-types/display/record-field.ts#format`
> **E2E Specs**: `specs/pages/data-components/column-format-duration.spec.ts`

---

## Overview

A measured time — a run's milliseconds, a step's timing — is printed the way a log or a status page writes it. The `duration` FIELD type has its own `displayFormat` presets (`h:mm`, `h:mm:ss`, `decimal`), which are clock readouts for a field the author declared.

`duration` is part of `ColumnFormatSchema`, the one vocabulary a table column and a `record-field` share, so the same time cannot print two ways on one page. It writes one compact figure, in the page language:

| Elapsed time  | Printed      | Rule                                   |
| ------------- | ------------ | -------------------------------------- |
| under 1 s     | `180 ms`     | milliseconds                           |
| under 10 s    | `1.4 s`      | one decimal; a whole value drops `.0`  |
| 10 s to 59 s  | `42 s`       | whole seconds                          |
| under 1 h     | `2 min 18 s` | `2 min` when no seconds are left       |
| 1 h and above | `1 h 05 min` | minutes on two digits; `1 h` when none |

**The unit is decided by where the value comes from, never guessed from its size.** A plain number is read as MILLISECONDS — the unit every system timing arrives in. A value bound to a `duration` field is read as SECONDS, the unit that field type stores (`INTERVAL` on PostgreSQL, whole seconds on SQLite). A magnitude heuristic would read a 138-second call as 138 ms and a 900 ms step as 15 minutes; the binding already knows which one it holds.

**Competitive context**: Airtable's duration field and Notion's number formats both format a stored length by a declared preset, and both assume one storage unit. CI dashboards (GitHub Actions, GitLab) print a run's time compactly — `1m 24s`, `42s` — which is the readout an operator scans a column of. Sovrium keeps the field type's clock presets for authored durations and adds the compact readout as a column format, so either can be chosen per surface.

---

## US-PAGES-DATA-COMPONENTS-COLUMN-FORMAT-DURATION: Elapsed-time display format

**As a** developer,
**I want to** declare `format: duration` on a table column or on a `record-field`,
**so that** a measured time renders as one compact, readable figure in the page language wherever it appears, whether it was stored as milliseconds in a number or as seconds in a duration field.

### Configuration

```yaml
tables:
  - name: pipeline_steps
    fields:
      - name: step
        type: single-line-text
      - name: elapsed_ms
        type: integer
pages:
  - name: pipeline
    path: /pipeline
    meta:
      lang: en-US
      title: Pipeline
      description: Build pipeline timings
    components:
      # In a grid: the column declares the format
      - type: table
        dataSource:
          table: pipeline_steps
        columns:
          - field: step
          - field: elapsed_ms
            label: Elapsed
            format: duration

      # In a row template: the record-field declares the SAME format
      - type: list
        dataSource:
          table: pipeline_steps
        children:
          - type: record-field
            format: duration
            props:
              field: elapsed_ms
```

### Acceptance Criteria

| Spec ID                                     | Criterion                                                                                                                                         | Status |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-COLUMN-FORMAT-DURATION-001        | A column formatted as duration prints a number of milliseconds as one compact elapsed time: `180 ms`, `1.4 s`, `2 min 18 s`                       | ✅     |
| APP-PAGES-COLUMN-FORMAT-DURATION-002        | The duration ladder drops a trailing `.0`, rounds 10 to 59 seconds to whole seconds, and pads the minutes of an hour to two digits (`1 h 05 min`) | ✅     |
| APP-PAGES-COLUMN-FORMAT-DURATION-003        | A column bound to a duration field reads the stored value as seconds, so 138 stored seconds print `2 min 18 s`                                    | ✅     |
| APP-PAGES-COLUMN-FORMAT-DURATION-004        | A record-field formatted as duration prints the same string as the column, for the same number                                                    | ✅     |
| APP-PAGES-COLUMN-FORMAT-DURATION-005        | On a French page a duration writes its decimal with a comma (`1,4 s`); an English page keeps the point                                            | ✅     |
| APP-PAGES-COLUMN-FORMAT-DURATION-006        | A duration cell uses tabular figures, like every numeric and date format                                                                          | ✅     |
| APP-PAGES-COLUMN-FORMAT-DURATION-007        | An empty duration reads as the muted dash every empty cell reads as, never `0 ms`, and a negative one prints its raw value                        | ✅     |
| APP-PAGES-COLUMN-FORMAT-DURATION-008        | `duration` is accepted at boot on a column and a record-field, and a misspelling of it is refused                                                 | ✅     |
| APP-PAGES-COLUMN-FORMAT-DURATION-REGRESSION | User can complete the full duration-format workflow                                                                                               | ✅     |

### Implementation References

- **Format literal**: `src/domain/models/app/pages/components/component-types/data/table/columns.ts` → `ColumnFormatSchema`
- **record-field format**: `src/domain/models/app/pages/components/component-types/display/record-field.ts` → `recordFieldFields.format` (the same vocabulary, not a second one)
- **Arithmetic**: `src/domain/kernel/format/duration-format.ts` — the compact readout beside the field type's clock presets, which already parse PostgreSQL interval text into seconds
- **Dispatch**: `src/domain/models/app/tables/cell-value-format.ts` → `formatCellValue`, a TOTAL `Record<ColumnFormat, …>` so a literal added without a renderer is a type error

### Implementation Notes

- **Milliseconds on a number, seconds on a duration field.** The binding decides the unit. Every system timing Sovrium exposes (an automation run's `durationMs`, a step's measured time) is milliseconds; the `duration` field type stores seconds and its published documentation says so. Reading both through one unit would put one of them off by a factor of a thousand.
- **The figure follows the page language.** Only the decimal separator changes between English and French (`1.4 s`, `1,4 s`); the unit symbols `ms`, `s`, `min` and `h` are the international ones and read the same in both.
- **Nothing is invented for bad data.** A null reads as the muted dash every empty cell reads as, rather than `0 ms`, which would claim a step finished instantly. A negative number or a value that is not a number prints as stored: the reader sees the bad data instead of a plausible elapsed time.
- **Tabular figures.** Like every numeric and date format, a duration cell sets tabular figures so a column of timings lines up digit under digit.

---

## Coverage Summary

| User Story                                      | Title                       | Spec Count | Status |
| ----------------------------------------------- | --------------------------- | ---------- | ------ |
| US-PAGES-DATA-COMPONENTS-COLUMN-FORMAT-DURATION | Elapsed-time display format | 9          | ✅     |
| **Total**                                       |                             | **9**      |        |
