/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What becomes of each row of a file against the records the table holds: the
 * records are looked up a slice of the file at a time, and the verdict is one
 * for the whole file (`import-verdict-service`).
 */

import { Effect } from 'effect'
import {
  comparedValues,
  fieldOfCompared,
  type ComparedValues,
} from '@/domain/models/app/tables/import-comparison-service'
import { recogniserOf } from '@/domain/models/app/tables/import-recogniser-service'
import { judgeRows, type RowVerdict } from '@/domain/models/app/tables/import-verdict-service'
import { findTableByName } from '@/domain/models/app/tables/table-lookup-service'
import { rowsAsStored } from '../record-write-values'
import {
  findAlikes,
  findHolders,
  recognisingValueOf,
  type ImportComparison,
  type ImportField,
} from './import-lookups'
import { importLanguagesOf, importReachOf, slicesOf, type ImportContext } from './import-reach'

type Row = Readonly<Record<string, unknown>>

/** The verdict on every row, and the stored records it speaks of. */
export interface JudgedImport {
  /** The field that recognises a row, when the file fills one. */
  readonly recogniser?: string | undefined
  readonly verdicts: readonly RowVerdict[]
  /** The stored record of each id a verdict names. */
  readonly stored: ReadonlyMap<string, Row>
}

/** Nothing the reader may read: every row is new to her. */
const allNew = (rows: readonly Row[], recogniser?: string): JudgedImport => ({
  recogniser,
  verdicts: rows.map(() => ({ kind: 'added' })),
  stored: new Map(),
})

const lookUp = (
  comparison: ImportComparison,
  recogniser: ImportField | undefined,
  rows: readonly ComparedValues[]
) =>
  Effect.gen(function* () {
    const alikes = yield* findAlikes(comparison, rows)
    const found =
      recogniser === undefined
        ? { stored: [], holders: new Map() }
        : yield* findHolders(comparison, recogniser, rows)
    return {
      alikes: rows.map((row) => alikes.alikeOf(row)),
      holders: [...found.holders],
      stored: [...alikes.stored, ...found.stored],
    }
  })

/** The rows as compared, and the field that recognises each. */
const comparisonOf = (context: ImportContext, rows: readonly Row[], chosen: string | undefined) =>
  Effect.gen(function* () {
    const { app, tableName } = context
    const declared = findTableByName(app.tables, tableName)?.fields ?? []
    const languages = importLanguagesOf(app, tableName)
    const translatable = new Set(Object.keys(languages))
    const given = new Set(rows.flatMap((row) => Object.keys(row)))
    const fields = declared.filter((field) => given.has(field.name))
    const stored = yield* rowsAsStored(app, tableName, rows)
    const compared = stored.map((row) => comparedValues(fields, row, translatable))
    const reach = yield* importReachOf(context)
    const filled = new Set(
      compared.flatMap((row) => Object.keys(row).map((name) => fieldOfCompared(name, translatable)))
    )
    const usable = new Set([...filled].filter((name) => reach?.compares(name) === true))
    const recogniser = recogniserOf(declared, usable, chosen)
    return { compared, recogniser, reach, fields, languages }
  })

/**
 * The field that recognises a row of this file: the one the reader chose, else
 * the unique field the file fills, else the record's name.
 */
export const importRecogniser = (
  context: ImportContext,
  rows: readonly Row[],
  chosen: string | undefined
) =>
  Effect.map(comparisonOf(context, rows, chosen), ({ recogniser }) => recogniser?.name).pipe(
    Effect.withSpan('tables.import-recogniser', {
      attributes: { 'table.name': context.tableName },
    })
  )

/** Judge `rows`, whose links already hold the ids they tie to. */
export const judgeImport = (
  context: ImportContext,
  rows: readonly Row[],
  chosen: string | undefined
) =>
  Effect.gen(function* () {
    const { compared, recogniser, reach, fields, languages } = yield* comparisonOf(
      context,
      rows,
      chosen
    )
    if (reach === undefined) return allNew(rows, recogniser?.name)
    const comparison: ImportComparison = { context, reach, fields, languages }
    const found = yield* Effect.forEach(slicesOf(compared), (slice) =>
      lookUp(comparison, recogniser, slice)
    )
    const alikes = found.flatMap((slice) => slice.alikes)
    const verdicts = judgeRows({
      rows: compared.map((values) => ({
        values,
        recognisedBy:
          recogniser === undefined ? undefined : recognisingValueOf(comparison, recogniser, values),
      })),
      alikeOf: (index) => alikes[index] ?? [],
      holders: new Map(found.flatMap((slice) => slice.holders)),
    })
    const judged: JudgedImport = {
      recogniser: recogniser?.name,
      verdicts,
      stored: new Map(
        found.flatMap((slice) =>
          slice.stored.map((record) => [String(record['id']), record] as const)
        )
      ),
    }
    return judged
  }).pipe(
    Effect.withSpan('tables.judge-import', {
      attributes: { 'table.name': context.tableName, rows: rows.length },
    })
  )
