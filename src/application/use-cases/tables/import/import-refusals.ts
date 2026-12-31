/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The rows of a file the import would refuse, foreseen by its check. It writes
 * nothing and holds nothing: what changes before the import is the import's to
 * tell. A record the reader may not read is not there, so a unique value only
 * such a record holds is answered as a free one.
 */

import { Effect } from 'effect'
import { ImportMatchRepository } from '@/application/ports/repositories/tables/import-match-repository'
import { readerLanguageTranslator } from '@/domain/models/app/languages/translation-resolver'
import { ruleColumnsOf } from '@/domain/models/app/tables/business-rule-service'
import { fieldsOutOfBounds } from '@/domain/models/app/tables/import-bounds-service'
import { isNotThereYet } from '@/domain/models/app/tables/import-cells-service'
import { comparedValues } from '@/domain/models/app/tables/import-comparison-service'
import { storedReadingOf } from '@/domain/models/app/tables/import-recogniser-service'
import {
  refusedRowsOf,
  takenValues,
  type RowRefusal,
  type UniqueRow,
} from '@/domain/models/app/tables/import-refusal-service'
import { findTableByName } from '@/domain/models/app/tables/table-lookup-service'
import { uniqueFieldSetsOf } from '@/domain/models/app/tables/unique-collision-visibility-service'
import { foreseenBatchCreateViolations } from '../batch-business-rules'
import { refusedWriteValues, rowsAsStored } from '../record-write-values'
import {
  importLanguagesOf,
  importReachOf,
  slicesOf,
  type ImportContext,
  type ImportReach,
} from './import-reach'
import { writableFieldsOf } from './read-import-rows'
import type { ImportField } from './import-lookups'
import type { RowVerdict } from '@/domain/models/app/tables/import-verdict-service'
import type { UnreadValue } from '@/domain/models/import/written-rows-service'

type Row = Readonly<Record<string, unknown>>

/** A row as it would be stored, with its place in the file. */
interface PlacedRow {
  readonly row: number
  readonly fields: Row
}

/** `row` with the values it gives to the fields `names` lists, less its empty ones. */
const givenIn = (row: Row, names: ReadonlySet<string>): Row =>
  Object.fromEntries(
    Object.entries(row).filter(([name, value]) => names.has(name) && value !== undefined)
  )

/** The rows holding a value their field refuses, or one that is not read (`unread`). */
export const refusedValues = (
  context: ImportContext,
  rows: readonly Row[],
  unread: readonly UnreadValue[]
) =>
  Effect.gen(function* () {
    const fields = writableFieldsOf(context)
    const writable = new Set(fields.map(({ name }) => name))
    const given = rows.map((row) => givenIn(row, writable))
    const refused = yield* refusedWriteValues(context.app, context.tableName, given)
    const invalid = [
      ...refused.map(({ index, field }) => ({ row: index, field })),
      ...given.flatMap((values, row) =>
        fieldsOutOfBounds(fields, values).map((field) => ({ row, field }))
      ),
    ]
    return refusedRowsOf([
      ...unread,
      ...invalid.map((value): RowRefusal => ({ ...value, reason: 'invalid' })),
    ])
  }).pipe(
    Effect.withSpan('tables.refused-import-values', {
      attributes: { 'table.name': context.tableName, rows: rows.length },
    })
  )

/**
 * What the app's own rules refuse of the rows to add. A rule reading a record
 * the import has yet to add cannot be judged before it is there: the import tells.
 */
const brokenRules = (context: ImportContext, rows: readonly PlacedRow[]) => {
  const { app, tableName, reader } = context
  const say = readerLanguageTranslator(app.languages, context.pageLanguage)
  const columns = ruleColumnsOf(findTableByName(app.tables, tableName))
  const judged = rows.filter(({ fields }) => !columns.some((name) => isNotThereYet(fields[name])))
  const { session, role, groups } = reader
  const scope = { session, app, tableName, userRole: role, userGroups: groups }
  return Effect.map(
    Effect.forEach(slicesOf(judged), (slice) => {
      const changes = slice.map(({ fields }) =>
        Object.fromEntries(Object.entries(fields).filter(([, value]) => !isNotThereYet(value)))
      )
      return Effect.map(foreseenBatchCreateViolations(scope, changes), (violations) =>
        violations.flatMap(({ index = 0, field, message, written }): readonly RowRefusal[] => {
          const row = slice[index]?.row
          return row === undefined
            ? []
            : [{ row, reason: 'rule', field, message: say(written ?? message) }]
        })
      )
    }),
    (found) => found.flat()
  )
}

/** The values of `field` the rows give that a record the reader may read holds. */
const heldValues = (
  { tableName }: ImportContext,
  reach: ImportReach | undefined,
  field: ImportField,
  rows: readonly UniqueRow[]
) =>
  Effect.gen(function* () {
    if (reach?.compares(field.name) !== true) return new Set<string>()
    const repo = yield* ImportMatchRepository
    const values = [...new Set(rows.flatMap((row) => row.values[field.name] ?? []))]
    const reads = storedReadingOf(field) ?? 'text'
    const found = yield* Effect.forEach(slicesOf(values), (slice) =>
      repo.recordsHolding({
        tableName,
        keys: [{ fields: [field.name], reads, languages: {}, values: slice }],
        rules: reach.rules,
        perValue: 1,
      })
    )
    return new Set(
      found
        .flat()
        .flatMap(({ record }) => comparedValues([field], record, new Set())[field.name] ?? [])
    )
  })

/** The unique values that are not free, each unique field looked up for all the rows at once. */
const takenByOthers = (context: ImportContext, rows: readonly PlacedRow[]) =>
  Effect.gen(function* () {
    const { app, tableName } = context
    const table = findTableByName(app.tables, tableName)
    const perLanguage = importLanguagesOf(app, tableName)
    const alone = new Set(
      (table === undefined ? [] : uniqueFieldSetsOf(table)).filter((set) => set.length === 1).flat()
    )
    const fields = writableFieldsOf(context).filter(
      (field) =>
        alone.has(field.name) &&
        perLanguage[field.name] === undefined &&
        storedReadingOf(field) !== undefined &&
        rows.some((row) => row.fields[field.name] !== undefined)
    )
    if (fields.length === 0) return []
    const given = rows.map(({ row, fields: values }) => ({
      row,
      values: comparedValues(fields, values, new Set()),
    }))
    const reach = yield* importReachOf(context)
    const held = yield* Effect.forEach(fields, (field) =>
      Effect.map(
        heldValues(context, reach, field, given),
        (values) => [field.name, values] as const
      )
    )
    return takenValues(given, new Map(held))
  })

/** `verdicts` with each row to add that the import would refuse told so, judged on `rows` as compared. */
export const foreseeRefusals = (
  context: ImportContext,
  rows: readonly Row[],
  verdicts: readonly RowVerdict[]
) =>
  Effect.gen(function* () {
    const { app, tableName } = context
    const writable = new Set(writableFieldsOf(context).map(({ name }) => name))
    const added = verdicts.flatMap(({ kind }, row) => (kind === 'added' ? [row] : []))
    const stored = yield* rowsAsStored(
      app,
      tableName,
      added.map((row) => givenIn(rows[row] ?? {}, writable))
    )
    const placed = stored.map((fields, index): PlacedRow => ({ row: added[index] ?? -1, fields }))
    const broken = yield* brokenRules(context, placed)
    const breaking = new Set(broken.map(({ row }) => row))
    const taken = yield* takenByOthers(
      context,
      placed.filter(({ row }) => !breaking.has(row))
    )
    const refused = refusedRowsOf([...broken, ...taken])
    return verdicts.map((verdict, row): RowVerdict => {
      const why = refused.get(row)
      return why === undefined ? verdict : { kind: 'refused', why }
    })
  }).pipe(
    Effect.withSpan('tables.foresee-import-refusals', {
      attributes: { 'table.name': context.tableName, rows: rows.length },
    })
  )
