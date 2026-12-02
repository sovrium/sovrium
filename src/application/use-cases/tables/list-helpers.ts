/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { tableControls } from '@/domain/models/app/pages/record-control-service'
import { writeOnlyBlock } from '@/domain/models/app/tables/field-read-filter-service'
import { listedSheetSummaryOf } from '@/domain/models/app/tables/fields/field-types/advanced/sheet-document-read-service'
import { sheetFieldNamesOf } from '@/domain/models/app/tables/fields/field-types/advanced/sheet-document-service'
import { transformRecords } from '@/domain/models/app/tables/record-transformer-service'
import { findTableByName } from '@/domain/models/app/tables/table-lookup-service'
import { cellColorsBlock } from './cell-colors-block'
import { disabledControlsBlock } from './disabled-controls-block'
import { locksBlock } from './locks-block'
import type { ReaderRow } from './rows-as-reader-reads'
import type { App } from '@/domain/models/app'
import type {
  TransformedRecord,
  RecordFieldValue,
  FormattedFieldValue,
} from '@/domain/models/app/tables/record-transformer-service'

/**
 * The names `?fields=` accepts that are NOT user columns.
 *
 * They live at the ROOT of the response envelope rather than inside `fields`,
 * so a selection may name one but never places it in the selected object.
 *
 * Two layers once held two vocabularies for the same question: this module
 * served `id`, `createdAt` AND `updatedAt` while a gate in front of it allowed
 * only `id`, so `?fields=id,createdAt` was refused with a 400 before reaching
 * the selection. That gate is gone — a name matching nothing the caller may
 * read is omitted, as a field they may not read is — and this set is the one
 * vocabulary left.
 */
export const SELECTABLE_SYSTEM_FIELDS: ReadonlySet<string> = new Set([
  'id',
  'createdAt',
  'updatedAt',
])

/**
 * Apply field selection to transform records into flat structure
 * When fields parameter is specified, returns records with only selected fields
 * Maintains Airtable-style structure: { id, fields: { ... }, createdAt, updatedAt }
 *
 * The envelope is carried through UNTOUCHED and only `fields` is rebuilt, which
 * is the whole of the correction here. The previous version reconstructed each
 * record from four named keys, so `createdBy` / `updatedBy` / `deletedBy`
 * silently vanished whenever a selection was supplied — authorship metadata
 * that sits beside `id` at the root and has no business disappearing because
 * the caller narrowed which USER columns it wanted. Spreading also means the
 * next root-level key is preserved by default instead of needing this function
 * edited to keep it.
 */
export function applyFieldSelection(
  records: readonly TransformedRecord[],
  fields: string
): readonly TransformedRecord[] {
  const fieldNames = fields.split(',').map((f) => f.trim())

  return records.map((record) => {
    // Build fields object with only requested fields
    const selectedFields = fieldNames.reduce<
      Record<string, RecordFieldValue | FormattedFieldValue>
    >((acc, fieldName) => {
      // Skip system fields (id, createdAt, updatedAt) - they're at root level
      if (SELECTABLE_SYSTEM_FIELDS.has(fieldName)) {
        return acc
      }

      // Include user field if it exists
      if (record.fields[fieldName] !== undefined) {
        return { ...acc, [fieldName]: record.fields[fieldName] }
      }

      return acc
    }, {})

    return { ...record, fields: selectedFields }
  })
}

/**
 * Page size applied when a request names none.
 *
 * Exported because `page` is translated to an `offset` at the route boundary
 * (`offset = (page - 1) * limit`), which needs the same fallback this function
 * uses. Two independent defaults would make `?page=2` skip a different number of
 * rows than the envelope then reports.
 */
export const DEFAULT_PAGE_SIZE = 10

/** The pagination block of a list response. */
export interface PaginationMeta {
  readonly page: number
  readonly limit: number
  readonly offset: number
  readonly total: number
  readonly totalPages: number
  readonly hasNextPage: boolean
  readonly hasPreviousPage: boolean
}

/**
 * Describe the page a request asked for, WITHOUT cutting it.
 *
 * Split out from {@link applyPagination} because the two halves stopped being
 * inseparable the moment `LIMIT`/`OFFSET` moved into SQL. On that path the
 * engine has already returned exactly one page, and slicing it a second time
 * with the same offset is not a no-op — `page2.slice(4, 8)` over four rows is
 * EMPTY. The failure has the nastiest possible shape: page 1 (offset 0) stays
 * perfect while every later page silently returns nothing.
 *
 * `total` is therefore a parameter rather than something inferred from the
 * array. Under pushdown the array is one window and the count comes from a
 * separate `COUNT(*)` over the same filter.
 */
export function buildPaginationMeta(
  totalRecords: number,
  limit?: number,
  offset?: number
): PaginationMeta {
  const paginationLimit = limit ?? DEFAULT_PAGE_SIZE
  const paginationOffset = offset ?? 0

  return {
    page: Math.floor(paginationOffset / paginationLimit) + 1,
    limit: paginationLimit,
    offset: paginationOffset,
    total: totalRecords,
    totalPages: Math.ceil(totalRecords / paginationLimit),
    hasNextPage: paginationOffset + paginationLimit < totalRecords,
    hasPreviousPage: paginationOffset > 0,
  }
}

/**
 * Apply pagination to records and calculate pagination metadata.
 *
 * The in-memory route: the caller holds every matching row and this cuts the
 * window out of it. Still used wherever the whole result set is genuinely
 * needed in memory — the `groupBy` path, which partitions the FULL array, and
 * the trash listing.
 */
export function applyPagination(
  records: readonly TransformedRecord[],
  totalRecords: number,
  limit?: number,
  offset?: number
): {
  readonly paginatedRecords: readonly TransformedRecord[]
  readonly pagination: PaginationMeta
} {
  const pagination = buildPaginationMeta(totalRecords, limit, offset)

  return {
    paginatedRecords: records.slice(pagination.offset, pagination.offset + pagination.limit),
    pagination,
  }
}

/**
 * Process and transform records with filtering and field selection
 */
export function processRecords(config: {
  /** Each row as its reader reads it (`rowsAsReaderReads`): the stored row and her fields of it. */
  readonly rows: readonly ReaderRow[]
  readonly app: App
  readonly tableName: string
  readonly userRole: string
  /** The caller's groups: a field read grant may name a group. */
  readonly userGroups: readonly string[]
  readonly format?: 'display'
  readonly timezone?: string
  /** The operator timezone a display-formatted date falls back to (see `TransformOptions`). */
  readonly operatorTimezone?: string
  readonly fields?: string
  /** The language translatable fields are served in (see `transformRecord`). */
  readonly language?: string | undefined
}): readonly TransformedRecord[] {
  const { rows, app, tableName, userRole, userGroups, format, timezone, fields } = config
  const { operatorTimezone } = config
  const records = rows.map(({ stored }) => stored)
  const filteredRecords = rows.map(({ readable }) => readable)

  // Each record says which of its write-only fields hold a value, which of its
  // controls are disabled and what the rules lock, all judged on the stored row.
  const controls = tableControls(app, tableName)
  const transformedRecords = transformRecords(filteredRecords, {
    format,
    app,
    tableName,
    timezone,
    ...(operatorTimezone === undefined ? {} : { operatorTimezone }),
    ...(config.language === undefined ? {} : { language: config.language }),
  }).map((record, index) => ({
    ...record,
    ...writeOnlyBlock({ app, tableName, userRole, userGroups, record: records[index] ?? {} }),
    ...disabledControlsBlock(controls, records[index] ?? {}, filteredRecords[index] ?? {}),
    ...locksBlock({ app, tableName, userRole, userGroups, record: records[index] ?? {} }),
    ...cellColorsBlock({ app, tableName, userRole, userGroups, record: records[index] ?? {} }),
  })) as TransformedRecord[]

  // A list shows a sheet as its summary, never a cell ({@link summarizedSheets}).
  const summarized = summarizedSheets(app, tableName, transformedRecords, records)

  // Apply field selection if specified
  return fields ? applyFieldSelection(summarized, fields) : summarized
}

/**
 * Each record with its readable `sheet` fields as their summary: the version,
 * the cell counts, the stored size and the sheet names. A field the reader may
 * not read is already gone, and stays gone.
 */
const summarizedSheets = (
  app: App,
  tableName: string,
  transformed: readonly TransformedRecord[],
  stored: readonly Record<string, unknown>[]
): readonly TransformedRecord[] => {
  const names = sheetFieldNamesOf(findTableByName(app.tables, tableName)?.fields ?? [])
  if (names.length === 0) return transformed
  return transformed.map((record, index) => {
    const shown = names.filter((name) => Object.hasOwn(record.fields, name))
    if (shown.length === 0) return record
    const summaries = shown.map(
      (name) => [name, listedSheetSummaryOf(stored[index]?.[name])] as const
    )
    return { ...record, fields: { ...record.fields, ...Object.fromEntries(summaries) } }
  })
}

/**
 * Rows read into their response shape between two yields. Cleaning one 5 KB
 * rich-text cell costs about 0.1 ms, so a chunk holds the event loop for a few
 * tens of milliseconds at most, however many rows an export reads.
 */
export const PROCESS_CHUNK_ROWS = 200

/** The rows cut into consecutive chunks of at most `size`. */
const chunksOf = <A>(rows: readonly A[], size: number): readonly (readonly A[])[] =>
  Array.from({ length: Math.ceil(rows.length / size) }, (_, index) =>
    rows.slice(index * size, (index + 1) * size)
  )

/**
 * {@link processRecords} over `PROCESS_CHUNK_ROWS` rows at a time, yielding to
 * every other fiber and request between two chunks, so a read of every row of
 * a table (an export) never blocks the server while its cells are cleaned.
 * Each row is processed exactly as {@link processRecords} processes it.
 */
export const processRecordsInChunks = (
  config: Parameters<typeof processRecords>[0]
): Effect.Effect<readonly TransformedRecord[]> =>
  Effect.forEach(chunksOf(config.rows, PROCESS_CHUNK_ROWS), (rows, index) =>
    (index === 0 ? Effect.void : Effect.yieldNow).pipe(
      Effect.andThen(Effect.sync(() => processRecords({ ...config, rows })))
    )
  ).pipe(
    Effect.map((chunks) => chunks.flat()),
    Effect.withSpan('tables.process-records-in-chunks', {
      attributes: { tableName: config.tableName, rows: config.rows.length },
    })
  )
