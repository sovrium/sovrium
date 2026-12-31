/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Which record of a table goes by a name, for the reader of a records list
 * (`?named=<field>:<text>`): what a picker asks before it offers to create one.
 *
 * Asked of the whole table, never of the page: a record that has the name may
 * be past the first ones listed, or spelled with other capitals or accents
 * than the text a list is narrowed by. The names are looked up in one
 * statement, as an import looks up the names of its file; the record found is
 * then read by the records list itself, under the reader's own conditions, so
 * one she may not read, or reads without its name, is answered as no record.
 */

import { Effect } from 'effect'
import { ImportMatchRepository } from '@/application/ports/repositories/tables/import-match-repository'
import { nameKeyOf } from '@/domain/kernel/matching/name-key'
import { maskedFieldNamesFor } from '@/domain/models/app/tables/field-read-filter-service'
import { nameFoldOf, nameSpellings } from '@/domain/models/app/tables/name-fold-service'
import { importLanguagesOf } from './import/import-reach'
import { listFilterForReader } from './list-filter-for-reader'
import { createListRecordsProgram } from './list-records-program'
import { linkReadOptions, type ListRecordsConfig } from './list-records-query'
import { filterToReaderRows, readerRowsOf } from './row-read-admission'
import type { NamedRecord } from '@/domain/models/api/tables/named-record'
import type { ListRecordsResponse } from '@/domain/models/api/tables/tables'

/** The name looked for, and the field that holds names. */
export interface NameAsked {
  readonly field: string
  readonly text: string
}

type ListedRecord = ListRecordsResponse['records'][number]

const FOLD = nameFoldOf(nameKeyOf)

/** The most records of one name read back: the first the reader may read answers. */
const HOLDERS_READ = 10

/** The first of `ids` whose record is among `records` and shows its reader a name, or `null`. */
const firstNamed = (
  field: string,
  ids: readonly string[],
  records: readonly ListedRecord[]
): NamedRecord | null => {
  const names = new Map(records.map((record) => [record.id, record.fields[field]]))
  const id = ids.find((held) => typeof names.get(held) === 'string' && names.get(held) !== '')
  return id === undefined ? null : { id, name: names.get(id) as string }
}

/** The ids of the first records of the table that have the name, among the rows `list` admits. */
const holdersOf = (list: ListRecordsConfig, { field, text }: NameAsked) =>
  Effect.gen(function* () {
    const { app, tableName } = list
    const { reader } = linkReadOptions(list)
    const { admission } = yield* readerRowsOf(app, tableName, reader)
    const ruled = yield* listFilterForReader(list, reader)
    const within = yield* filterToReaderRows(ruled, admission, list.sharedIds)
    const repo = yield* ImportMatchRepository
    const languages = importLanguagesOf(app, tableName)
    const values = nameSpellings(FOLD, nameKeyOf, text)
    const found = yield* repo.recordsHolding({
      tableName,
      keys: [{ fields: [field], reads: 'text', languages, fold: FOLD, values }],
      rules: within?.and ?? [],
      perValue: HOLDERS_READ,
    })
    return found.map(({ record }) => String(record['id']))
  }).pipe(
    Effect.withSpan('tables.holders-of-name', { attributes: { 'table.name': list.tableName } })
  )

/**
 * The record of `list`'s table that has the name asked, or `null`: the first
 * created of several. `list` is the list's own request without the narrowing
 * by the text; `page`, the records it answered, one of which costs no more read.
 */
export const recordOfName = (
  list: ListRecordsConfig,
  asked: NameAsked,
  page: readonly ListedRecord[]
) =>
  Effect.gen(function* () {
    const { app, tableName, userRole: role, userGroups: groups = [] } = list
    const { field } = asked
    if (maskedFieldNamesFor(app, tableName, [{ role, groups }]).has(field)) return null
    const ids = yield* holdersOf(list, asked)
    const [first] = ids
    if (first === undefined) return null
    const listed = firstNamed(field, [first], page)
    if (listed !== null) return listed
    const { session, sharedIds, language, filter } = list
    const read = yield* createListRecordsProgram({
      ...{ session, tableName, app, userRole: role, userGroups: groups, sharedIds, language },
      filter: { and: [...(filter?.and ?? []), { field: 'id', operator: 'in', value: ids }] },
      ...{ fields: field, limit: ids.length, withoutTotal: true },
    })
    return firstNamed(field, ids, read.records)
  }).pipe(
    Effect.withSpan('tables.record-of-name', { attributes: { 'table.name': list.tableName } })
  )
