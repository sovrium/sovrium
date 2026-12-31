/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The records the rows of a file could be, looked up by the SET of values the
 * rows give: the ones a row could be identical to, by every field the rows all
 * fill, and the ones the recognising field names.
 */

import { Effect } from 'effect'
import {
  ImportMatchRepository,
  type ImportMatch,
  type ImportMatchKey,
} from '@/application/ports/repositories/tables/import-match-repository'
import { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import {
  comparedValues,
  type ComparedValues,
} from '@/domain/models/app/tables/import-comparison-service'
import { isReadAsName, storedReadingOf } from '@/domain/models/app/tables/import-recogniser-service'
import { matchKeyOf } from '@/domain/models/import/match-name-service'
import { filterReadableLinks, type LinkMap } from '../linked-row-visibility'
import { getManyToManyFieldSpecs, linkReadOf } from '../many-to-many-fields'
import { NAME_FOLD, spellingsOf } from './import-names'
import type { ImportContext, ImportReach } from './import-reach'
import type { Table } from '@/domain/models/app'
import type { HeldRecord, Holders } from '@/domain/models/app/tables/import-verdict-service'

type Row = Readonly<Record<string, unknown>>
export type ImportField = Table['fields'][number]

/** The records read back for one value, beyond the rows of the file giving it. */
const SPARE_RECORDS = 10

/** What the lookups of one import share. */
export interface ImportComparison {
  readonly context: ImportContext
  readonly reach: ImportReach
  /** The fields the file fills. */
  readonly fields: readonly ImportField[]
  /** The language read of each field stored per language. */
  readonly languages: Readonly<Record<string, string>>
}

/** Records looked up: as they are compared, and as they are stored. */
interface FoundRecords {
  readonly held: readonly HeldRecord[]
  readonly stored: readonly Row[]
}

/** The name a field's value is compared under: the default language's, for one stored per language. */
const comparedNameOf = ({ languages }: ImportComparison, field: string): string =>
  languages[field] === undefined ? field : `${field}.${languages[field]}`

/** What recognises a row, or a record: the field's value, read as a name when it is one. */
export const recognisingValueOf = (
  comparison: ImportComparison,
  recogniser: ImportField,
  values: ComparedValues
): string | undefined => {
  const value = values[comparedNameOf(comparison, recogniser.name)]
  if (value === undefined || !isReadAsName(recogniser)) return value
  const name = matchKeyOf(value)
  return name === '' ? undefined : name
}

/** The records linked to each of `records` through the fields holding a list, as the reader reads them. */
const linkListsOf = (comparison: ImportComparison, records: readonly Row[]) =>
  Effect.gen(function* () {
    const { app, tableName, reader } = comparison.context
    const given = new Set(comparison.fields.map((field) => field.name))
    const specs = getManyToManyFieldSpecs(app.tables, tableName).filter((spec) =>
      given.has(spec.fieldName)
    )
    if (specs.length === 0 || records.length === 0) return {} as LinkMap
    const repo = yield* TableRepository
    const links = yield* repo.readManyToMany({
      sourceTable: tableName,
      sourceIds: records.map((record) => record['id'] as string | number),
      fields: specs.map(linkReadOf),
    })
    return yield* filterReadableLinks(app, specs, links, reader)
  })

const comparedRecords = (comparison: ImportComparison, matches: readonly ImportMatch[]) =>
  Effect.gen(function* () {
    const { fields, languages, reach } = comparison
    const translatable = new Set(Object.keys(languages))
    const stored = matches.map((match) => match.record)
    const links = yield* linkListsOf(comparison, stored)
    const unread = new Set(
      fields.map((field) => field.name).filter((name) => !reach.compares(name))
    )
    const held = stored.map((record): HeldRecord => {
      const id = String(record['id'])
      const values = comparedValues(fields, { ...record, ...links[id] }, translatable)
      return { id, values, unread }
    })
    const found: FoundRecords = { held, stored }
    return found
  })

/** The lookup of one field's values among those the rows give. */
const keyOfField = (
  comparison: ImportComparison,
  field: ImportField,
  rows: readonly ComparedValues[]
): ImportMatchKey => {
  const name = comparedNameOf(comparison, field.name)
  return {
    fields: [field.name],
    reads: storedReadingOf(field) ?? 'text',
    languages: comparison.languages,
    values: [...new Set(rows.flatMap((row) => row[name] ?? []))],
  }
}

/** The records some rows could be identical to, looked up by every field the rows all fill. */
export const findAlikes = (comparison: ImportComparison, rows: readonly ComparedValues[]) =>
  Effect.gen(function* () {
    const shared = comparison.fields.filter((field) => {
      const name = comparedNameOf(comparison, field.name)
      const compares = storedReadingOf(field) !== undefined && comparison.reach.compares(field.name)
      return compares && rows.every((row) => row[name] !== undefined)
    })
    const signature = (values: ComparedValues): string =>
      JSON.stringify(shared.map((field) => values[comparedNameOf(comparison, field.name)]))
    if (rows.length === 0 || shared.length === 0) {
      return { stored: [], alikeOf: (): readonly HeldRecord[] => [] }
    }
    const repeats = [...Map.groupBy(rows, signature).values()].map((same) => same.length)
    const repo = yield* ImportMatchRepository
    const matches = yield* repo.recordsHolding({
      tableName: comparison.context.tableName,
      keys: shared.map((field) => keyOfField(comparison, field, rows)),
      rules: comparison.reach.rules,
      perValue: repeats.reduce((most, each) => Math.max(most, each), 0) + SPARE_RECORDS,
    })
    const { held, stored } = yield* comparedRecords(comparison, matches)
    const alike = Map.groupBy(held, (record) => signature(record.values))
    return { stored, alikeOf: (row: ComparedValues) => alike.get(signature(row)) ?? [] }
  }).pipe(Effect.withSpan('tables.find-import-alikes', { attributes: { rows: rows.length } }))

/** The records holding each value of the recognising field, by that value. */
export const findHolders = (
  comparison: ImportComparison,
  recogniser: ImportField,
  rows: readonly ComparedValues[]
) =>
  Effect.gen(function* () {
    const key = keyOfField(comparison, recogniser, rows)
    const repo = yield* ImportMatchRepository
    const matches =
      key.values.length === 0
        ? []
        : yield* repo.recordsHolding({
            tableName: comparison.context.tableName,
            keys: [
              isReadAsName(recogniser)
                ? { ...key, fold: NAME_FOLD, values: spellingsOf(key.values) }
                : key,
            ],
            rules: comparison.reach.rules,
            perValue: SPARE_RECORDS,
          })
    const { held, stored } = yield* comparedRecords(comparison, matches)
    const counted = held.map((record, index) => ({ record, match: matches[index]! }))
    const byValue = Map.groupBy(
      counted,
      ({ record }) => recognisingValueOf(comparison, recogniser, record.values) ?? ''
    )
    const holders = new Map(
      [...byValue].map(([value, same]): readonly [string, Holders] => {
        // Each spelling the database told apart was counted on its own.
        const totals = new Map(same.map(({ match }) => [match.held, match.total]))
        return [
          value,
          {
            total: [...totals.values()].reduce((sum, total) => sum + total, 0),
            records: same.map(({ record }) => record),
          },
        ]
      })
    )
    return { stored, holders }
  }).pipe(Effect.withSpan('tables.find-import-holders', { attributes: { rows: rows.length } }))
