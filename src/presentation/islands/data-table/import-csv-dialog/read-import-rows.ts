/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { escapeCsvCell } from '@/domain/kernel/format/csv-format'
import { nameKeyOf } from '@/domain/kernel/matching/name-key'
import { fieldsTheFileMustFill, isSingleChoice, storedChoice } from './field-reading'
import type { FieldMetaMap } from '../../hooks/use-inline-editing'
import type { ColumnMapping, CsvPreview, ImportRow, ReportedRow, ValueMappings } from './types'

interface BuildRecordsFromCsvParams {
  /** Every data row of the file, split into cells. */
  readonly rows: CsvPreview['rows']
  readonly editableMappings: readonly ColumnMapping[]
  readonly fieldMeta: FieldMetaMap | undefined
  readonly valueMappings: ValueMappings
  /** The reason a row leaving the required `field` empty is reported with. */
  readonly requiredWords: (field: string) => string
}

interface BuildRecordsResult {
  readonly rows: readonly ImportRow[]
  readonly errorRows: readonly ReportedRow[]
}

const LAST = 1e6

/** The columns filling a field, in the order they are put together. */
export const columnsFilling = (
  mappings: readonly ColumnMapping[],
  field: string | undefined
): readonly number[] =>
  mappings
    .flatMap(({ tableField }, i) => (tableField === field ? [i] : []))
    .toSorted((a, b) => (mappings[a]?.place ?? LAST) - (mappings[b]?.place ?? LAST))

/**
 * Apply the column mappings to each data row of the file, partitioning
 * the result into rows that satisfy the required-field constraints (`rows`)
 * and rows that don't (`errorRows`). A single-choice field stores an option: a
 * cell the field has no option for is replaced by the option chosen for it, or
 * left out. Several columns in one field are joined by a space, the empty cells
 * left out.
 */
export function buildRecordsFromCsv(params: BuildRecordsFromCsvParams): BuildRecordsResult {
  const { rows, editableMappings, fieldMeta, valueMappings, requiredWords } = params
  const requiredFields = fieldsTheFileMustFill(fieldMeta)
  const filled = [...new Set(editableMappings.map(({ tableField }) => tableField))].flatMap(
    (field) =>
      field === undefined ? [] : [[field, columnsFilling(editableMappings, field)] as const]
  )
  const read = rows.map((cells) => {
    const fields: Record<string, string> = Object.fromEntries(
      filled.flatMap(([field, columns]) => {
        const meta = fieldMeta?.[field]
        const [first = 0] = columns
        const cell =
          columns.length < 2
            ? (cells[first] ?? '')
            : columns
                .map((i) => (cells[i] ?? '').trim())
                .filter((part) => part !== '')
                .join(' ')
        const value = isSingleChoice(meta) ? storedChoice(cell, meta, valueMappings[first]) : cell
        // An empty cell of a field with a default is left out, so the row takes the default.
        const leftOut = value === undefined || (meta?.hasDefault === true && value.trim() === '')
        return leftOut ? [] : [[field, value]]
      })
    )
    const missing = requiredFields.filter((f) => !fields[f] || fields[f].trim() === '')
    return { cells, record: { fields }, missing }
  })
  return {
    rows: read
      .filter(({ missing }) => missing.length === 0)
      .map(({ cells, record }) => ({ cells, record })),
    errorRows: read
      .filter(({ missing }) => missing.length > 0)
      .map(({ cells, missing }) => ({
        cells,
        reason: missing.map(requiredWords).join('; '),
      })),
  }
}

/** The heading of the report's last column, in English and in the page's language. */
export const REVIEW_COLUMN = ['csvImport.reviewColumn', 'To review'] as const

/** Whether `header` heads the reasons of a report this wizard wrote, which go into no field. */
export const isReviewColumn = (header: string, reviewColumn: string): boolean =>
  [reviewColumn, REVIEW_COLUMN[1]].some((name) => nameKeyOf(name) === nameKeyOf(header.trim()))

/**
 * The report: the reader's own file, holding only the rows to review, its
 * columns headed and separated as she wrote them, and one last column saying
 * why each row is there — so it can be fixed in a spreadsheet and imported as
 * it is. The reasons of an earlier report give way to the new ones.
 *
 * Every cell goes through the one CSV cell escaper like every other CSV this
 * app writes: a cell starting with `=`, `+`, `-` or `@` must open as text in a
 * spreadsheet, not run as a formula. The mark it gains is read back
 * (`read-csv.ts`).
 */
export function reportText(
  reported: readonly ReportedRow[],
  { headers, separator }: Pick<CsvPreview, 'headers' | 'separator'>,
  reviewColumn: string
): string {
  const earlier = isReviewColumn(headers.at(-1) ?? '', reviewColumn) ? headers.length - 1 : -1
  const lines = [{ cells: headers, reason: reviewColumn }, ...reported].map(
    ({ cells, reason }) => ({ own: cells.filter((_, i) => i !== earlier), reason })
  )
  // A row may hold more cells than the file has headings: none of them is lost.
  const width = lines.reduce((widest, { own }) => Math.max(widest, own.length), 0)
  return lines
    .map(({ own, reason }) =>
      [...own, ...Array<string>(width - own.length).fill(''), reason]
        .map((cell) => escapeCsvCell(cell, { delimiter: separator }))
        .join(separator)
    )
    .join('\n')
}

/** What a spreadsheet needs at the head of a file to read its accents: the UTF-8 byte order mark. */
const BYTE_ORDER_MARK = '\uFEFF'

/** The report as a file to download, when there is a row to review. */
export const reportUrl = (...[reported, ...file]: Parameters<typeof reportText>) =>
  reported.length === 0
    ? undefined
    : URL.createObjectURL(
        new Blob([BYTE_ORDER_MARK, reportText(reported, ...file)], { type: 'text/csv' })
      )
