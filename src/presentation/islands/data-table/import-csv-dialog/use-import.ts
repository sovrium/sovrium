/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { escapeCsvCell } from '@/domain/kernel/format/csv-format'
import { settleChunks, type SendAnswer } from './chunk-retry'
import { fieldsTheFileMustFill, isSingleChoice, storedChoice } from './field-reading'
import { csvLines, splitCsvLine } from './parser'
import type { FieldMetaMap } from '../../hooks/use-inline-editing'
import type { WriteAnswer } from '../../runtime/apply-write-words'
import type {
  ColumnMapping,
  CsvSeparator,
  DuplicateStrategy,
  ImportResult,
  ValidImportRecord,
  ValueMappings,
} from './types'

interface BuildRecordsFromCsvParams {
  readonly rawContent: string
  readonly editableMappings: readonly ColumnMapping[]
  readonly fieldMeta: FieldMetaMap | undefined
  /** The separator the file was read with — the preview's, so both read the same columns. */
  readonly separator: CsvSeparator
  readonly valueMappings: ValueMappings
}

interface BuildRecordsResult {
  readonly validRecords: readonly ValidImportRecord[]
  /** The file's line of each valid record, for the error report. */
  readonly validLines: readonly string[]
  readonly errorRows: readonly { line: string; reason: string }[]
}

/**
 * Apply the column mappings to each data line in the CSV body, partitioning
 * the result into rows that satisfy the required-field constraints
 * (`validRecords`) and rows that don't (`errorRows`). A single-choice field
 * stores an option: a cell the field has no option for is replaced by the
 * option chosen for it, or left out.
 */
export function buildRecordsFromCsv(params: BuildRecordsFromCsvParams): BuildRecordsResult {
  const { rawContent, editableMappings, fieldMeta, separator, valueMappings } = params
  const [, ...dataLines] = csvLines(rawContent)

  const requiredFields = fieldsTheFileMustFill(fieldMeta)

  return dataLines.reduce<BuildRecordsResult>(
    (acc, line) => {
      const cells = splitCsvLine(line, separator)
      const fields = editableMappings.reduce<Record<string, string>>((fieldAcc, mapping, i) => {
        if (mapping.tableField === undefined) return fieldAcc
        const meta = fieldMeta?.[mapping.tableField]
        const cell = cells[i] ?? ''
        const value = isSingleChoice(meta) ? storedChoice(cell, meta, valueMappings[i]) : cell
        // An empty cell of a field with a default is left out, so the row takes the default.
        const leftOut = value === undefined || (meta?.hasDefault === true && value.trim() === '')
        return leftOut ? fieldAcc : { ...fieldAcc, [mapping.tableField]: value }
      }, {})
      const missingFields = requiredFields.filter((f) => !fields[f] || fields[f].trim() === '')
      if (missingFields.length > 0) {
        return {
          ...acc,
          errorRows: [
            ...acc.errorRows,
            { line, reason: `Missing required field(s): ${missingFields.join(', ')}` },
          ],
        }
      }
      return {
        ...acc,
        validRecords: [...acc.validRecords, { fields }],
        validLines: [...acc.validLines, line],
      }
    },
    { validRecords: [], validLines: [], errorRows: [] }
  )
}

/**
 * Build the CSV blob URL for an error report (one row per failed line).
 *
 * The failed line is the imported file's own text, so it goes through the one
 * CSV cell escaper like every other CSV this app writes: a line starting with
 * `=`, `+`, `-` or `@` must open as text in a spreadsheet, not run as a formula.
 */
export function buildErrorReportUrl(
  errorRows: readonly { line: string; reason: string }[]
): string | undefined {
  if (errorRows.length === 0) return undefined
  const csv = [
    'Original Data,error',
    ...errorRows.map(({ line, reason }) => `${escapeCsvCell(line)},${escapeCsvCell(reason)}`),
  ].join('\n')
  return URL.createObjectURL(new Blob([csv], { type: 'text/csv' }))
}

/** The most rows one import call carries; a file is sent in chunks of this size. */
const IMPORT_CHUNK = 100

/** The answers refusing rows, for what they hold or for being too much at once, unless one says more. */
const REFUSALS: Readonly<Record<number, string>> = {
  400: 'Bad Request',
  409: 'Conflict',
  413: 'Too large',
}

/**
 * What the route's answer to one chunk means to the import, read from the write's
 * answer: any failure but a refusal of its rows stops the import.
 */
const sendAnswerOf = ({ status = 0, body }: WriteAnswer): SendAnswer => {
  if (status >= 200 && status < 300) return body as SendAnswer
  const refused = REFUSALS[status]
  if (refused === undefined) return undefined
  return { refused: (body as { readonly message?: string } | undefined)?.message ?? refused }
}

interface RunImportParams {
  readonly tableName: string
  readonly validRecords: readonly ValidImportRecord[]
  readonly validLines: readonly string[]
  readonly errorRows: readonly { line: string; reason: string }[]
  readonly duplicateStrategy: DuplicateStrategy
  readonly uniqueField: string | undefined
  /** The reason a row the import never sent is reported with. */
  readonly busyReason: string
}

/**
 * Import the rows through the table's import route — the one road an operator
 * can make silent (`import: { fireEvents: false }`) — in chunks, one after the
 * other, and return the combined `ImportResult` (created/updated/skipped/failed
 * + optional error-report URL). A chunk the route refuses is split until each
 * row it accepts is written; a row it refuses, or one never sent because the
 * import stopped, is failed and listed in the error report. The import is one
 * write of the page (`runtime/apply-write.ts`): every chunk carries its id, and
 * its answers together refresh every element reading the table, once; the
 * dialog says its own refusals. The duplicate strategy is applied by the
 * server: `skip` against the records the user may read, `overwrite` as an
 * upsert on the unique field. Without a unique field every row is created.
 */
export async function runImport(params: RunImportParams): Promise<ImportResult> {
  const { tableName, validRecords, validLines, errorRows, duplicateStrategy, uniqueField } = params
  const strategy = uniqueField === undefined ? 'create' : duplicateStrategy
  const rows = validRecords.map((record, i) => ({ record, line: validLines[i] ?? '' }))
  const chunks = Array.from({ length: Math.ceil(rows.length / IMPORT_CHUNK) }, (_, i) =>
    rows.slice(i * IMPORT_CHUNK, (i + 1) * IMPORT_CHUNK)
  )
  // The whole import is ONE write of the page, however many chunks carry it: the
  // elements reading the table read again once, from every chunk's answer.
  const { beginWrite, combinedAnswer, sendPart } = await import('../../runtime/apply-write')
  const write = beginWrite({ table: tableName, kind: 'create', quiet: true })
  let answers: readonly WriteAnswer[] = []
  const address = `/api/tables/${encodeURIComponent(tableName)}/records/import`
  // Each chunk is a part of the write: its counts when written, the route's reason
  // when it refuses the rows (400, 409 or 413), nothing when the import must stop.
  const settled = await settleChunks(chunks, async (sent) => {
    const records = sent.map(({ record }) => record)
    // No unique field: `mergeOn` is undefined, which the JSON body leaves out.
    const answer = await sendPart(address, { records, strategy, mergeOn: uniqueField }, write)
    answers = [...answers, answer]
    return sendAnswerOf(answer)
  })
  await write.settle(combinedAnswer(answers))
  const failed = [
    ...errorRows,
    ...settled.failed.map(({ row, reason }) => ({
      line: row.line,
      reason: reason ?? params.busyReason,
    })),
  ]
  return { ...settled, failed: failed.length, errorReportUrl: buildErrorReportUrl(failed) }
}
