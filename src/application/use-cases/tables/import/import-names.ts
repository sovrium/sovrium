/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Who has each name a file gives in the place of a link, among the records
 * the reader may read, and whether a name nobody has may be added.
 *
 * The names of one link are looked up as a set, in one statement, and compared
 * with {@link matchKeyOf}, the comparison `sovrium import` ties names with: the
 * two roads into an app read a name alike.
 */

import { Effect } from 'effect'
import {
  ImportMatchRepository,
  type ImportMatch,
} from '@/application/ports/repositories/tables/import-match-repository'
import { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import { mayCreateIn } from '@/domain/models/app/auth/organization-reach-service'
import {
  belongsToOrganizations,
  servesOrganizations,
} from '@/domain/models/app/auth/organizations-service'
import { comparedValues } from '@/domain/models/app/tables/import-comparison-service'
import {
  nameFieldOf,
  namesGiven,
  type ImportedLink,
  type NamesFound,
  type RecordKey,
  type Untied,
} from '@/domain/models/app/tables/import-links-service'
import { possibleNames } from '@/domain/models/app/tables/import-several-names-service'
import { nameFoldOf, nameSpellings } from '@/domain/models/app/tables/name-fold-service'
import {
  isRecordKeyShaped,
  isWrittenAsRecordId,
  recordKeySpellings,
} from '@/domain/models/app/tables/record-id-service'
import { checkRecordWriteValues } from '@/domain/models/app/tables/record-write-values-validation'
import { findMissingRequiredFieldNames } from '@/domain/models/app/tables/required-fields-validation'
import { findTableByName } from '@/domain/models/app/tables/table-lookup-service'
import { matchFoldKeyOf, matchKeyOf } from '@/domain/models/import/match-name-service'
import { authorizeCallerWrites } from '../permissions/caller-write-authority'
import {
  importLanguagesOf,
  importReachOf,
  slicesOf,
  type ImportContext,
  type ImportReach,
} from './import-reach'
import type { App, Table } from '@/domain/models/app'

/** The comparison of two names, as a database applies it: every sign set aside. */
export const NAME_FOLD = nameFoldOf(matchFoldKeyOf)

/** Every spelling a record of one of these names may be stored under. */
export const spellingsOf = (names: readonly string[]): readonly string[] => [
  ...new Set(names.flatMap((name) => nameSpellings(NAME_FOLD, matchFoldKeyOf, name))),
]

const keyOfRecord = ({ record }: ImportMatch): RecordKey => record['id'] as RecordKey

/** The name a record goes by, read from the first of `shown` holding one. */
const nameOf = (
  shown: readonly string[],
  languages: Readonly<Record<string, string>>,
  record: ImportMatch['record']
): string => {
  const fields = shown.map((name) => ({ name, type: 'single-line-text' }))
  const values = comparedValues(fields, record, new Set(Object.keys(languages)))
  const read = shown.map((name) =>
    languages[name] === undefined ? values[name] : values[`${name}.${languages[name]}`]
  )
  return read.find((value) => value !== undefined) ?? ''
}

/** The records of each name, by compared name. */
const holdersOf = (input: {
  readonly app: App
  readonly link: ImportedLink
  readonly reach: ImportReach
  readonly names: readonly string[]
}) =>
  Effect.gen(function* () {
    const { app, link, reach } = input
    const shown = link.shownFields.filter(reach.compares)
    if (shown.length === 0) return new Map() as NamesFound['holders']
    const repo = yield* ImportMatchRepository
    const languages = importLanguagesOf(app, link.relatedTable)
    const found = yield* Effect.forEach(slicesOf(input.names), (names) =>
      repo.recordsHolding({
        tableName: link.relatedTable,
        keys: [
          { fields: shown, reads: 'text', languages, fold: NAME_FOLD, values: spellingsOf(names) },
        ],
        rules: reach.rules,
        perValue: 1,
      })
    )
    const byName = Map.groupBy(found.flat(), ({ record }) =>
      matchKeyOf(nameOf(shown, languages, record))
    )
    const holders: NamesFound['holders'] = new Map(
      [...byName].map(([key, matches]) => [
        key,
        {
          total: matches.reduce((sum, match) => sum + match.total, 0),
          id: keyOfRecord(matches[0]!),
          written: nameOf(shown, languages, matches[0]!.record),
        },
      ])
    )
    return holders
  })

/** The records whose id is one of these texts, by text. */
const recordsById = (app: App, related: Table, reach: ImportReach, texts: readonly string[]) =>
  Effect.gen(function* () {
    const scopeTables = app.auth?.scopeTables
    const shaped = texts.filter((text) => isRecordKeyShaped(text, related, scopeTables))
    if (shaped.length === 0) return new Map<string, RecordKey>()
    const spelled = shaped.flatMap((text) =>
      recordKeySpellings(text, related, scopeTables).map((id) => [id, text] as const)
    )
    const repo = yield* ImportMatchRepository
    const found = yield* Effect.forEach(slicesOf(spelled), (slice) =>
      repo.recordsHolding({
        tableName: related.name,
        keys: [{ fields: ['id'], reads: 'key', languages: {}, values: slice.map(([id]) => id) }],
        rules: reach.rules,
        perValue: 1,
      })
    )
    const held = new Map(found.flat().map((match) => [String(match.record['id']), match]))
    return new Map(
      spelled.flatMap(([id, text]) => {
        const match = held.get(id)
        return match === undefined ? [] : [[text, keyOfRecord(match)] as const]
      })
    )
  })

/** Why no record can be added to `related` by a name alone, whatever the name. */
const refusalOfTable = (
  app: App,
  related: Table,
  nameField: string | undefined,
  reach: ImportReach | undefined
) =>
  Effect.map(OrganizationBoundary, (organization): Untied | undefined => {
    const shared = servesOrganizations(app) && !belongsToOrganizations(app, related.name)
    if (shared || !mayCreateIn(organization, related.name)) return { reason: 'not-allowed' }
    if (nameField === undefined) return { reason: 'not-tied' }
    const missing = findMissingRequiredFieldNames(related, { [nameField]: '' })
    if (missing.length === 0) return undefined
    const told = missing.filter((field) => reach?.compares(field) === true)
    return told.length === 0 ? { reason: 'not-tied' } : { reason: 'missing-field', missing: told }
  })

/** Why each name nobody has may not be added, by compared name. */
const refusalsOf = (
  { app, reader }: ImportContext,
  target: {
    readonly link: ImportedLink
    readonly related: Table
    readonly reach: ImportReach | undefined
  },
  names: readonly string[]
) =>
  Effect.gen(function* () {
    const { link, related, reach } = target
    const nameField = nameFieldOf(related, link.shownFields)
    const everyName = (why: Untied) => new Map(names.map((name) => [matchKeyOf(name), why]))
    const allowed =
      nameField === undefined
        ? names.map(() => true)
        : yield* authorizeCallerWrites(
            app,
            reader.session,
            related.name,
            names.map((name) => ({
              op: 'create' as const,
              tableName: related.name,
              fields: { [nameField]: name },
            }))
          )
    if (!allowed.includes(true)) return everyName({ reason: 'not-allowed' })
    const why = yield* refusalOfTable(app, related, nameField, reach)
    if (why !== undefined) return everyName(why)
    return new Map(
      names.flatMap((name, index) => {
        if (allowed[index] !== true) {
          return [[matchKeyOf(name), { reason: 'not-allowed' } as Untied] as const]
        }
        const { violations } = checkRecordWriteValues(related.fields, { [nameField ?? '']: name })
        return violations.length === 0
          ? []
          : [[matchKeyOf(name), { reason: 'not-tied' } as Untied] as const]
      })
    )
  })

const NOTHING_FOUND: NamesFound = {
  holders: new Map(),
  ids: new Map(),
  writtenAsId: () => false,
  refused: new Map(),
}

/** One text of each name, a text with no letter and no digit being none. */
const distinctNames = (texts: readonly string[]): readonly string[] =>
  [...new Map(texts.map((text) => [matchKeyOf(text), text] as const)).entries()]
    .filter(([key]) => key !== '')
    .map(([, text]) => text)

/**
 * What is known of the names one link is given in `cells`. `adds` is false for a write
 * whose new names were refused: each is then left untied.
 */
export const findNames = (
  context: ImportContext,
  link: ImportedLink,
  cells: readonly string[],
  adds: boolean
) =>
  Effect.gen(function* () {
    const { app, reader } = context
    const related = findTableByName(app.tables, link.relatedTable)
    if (related === undefined || cells.length === 0) return NOTHING_FOUND
    const reach = yield* importReachOf({ app, tableName: related.name, reader })
    const asked = distinctNames(link.many ? cells.flatMap(possibleNames) : cells)
    const holders: NamesFound['holders'] =
      reach === undefined ? new Map() : yield* holdersOf({ app, link, reach, names: asked })
    const texts = [
      ...new Set(cells.flatMap((cell) => namesGiven(matchKeyOf, link, cell, { holders }))),
    ]
    const unknown = texts.filter((text) => !holders.has(matchKeyOf(text)))
    const ids: ReadonlyMap<string, RecordKey> =
      reach === undefined ? new Map() : yield* recordsById(app, related, reach, unknown)
    const writtenAsId: NamesFound['writtenAsId'] = (text) =>
      isWrittenAsRecordId(text, related, app.auth?.scopeTables)
    const absent = distinctNames(unknown.filter((text) => !writtenAsId(text)))
    const refused = adds
      ? absent.length === 0
        ? new Map<string, Untied>()
        : yield* refusalsOf(context, { link, related, reach }, absent)
      : new Map(absent.map((name) => [matchKeyOf(name), { reason: 'not-tied' } as Untied]))
    const found: NamesFound = { holders, ids, writtenAsId, refused }
    return found
  }).pipe(
    Effect.withSpan('tables.find-import-names', {
      attributes: { 'table.name': link.relatedTable, names: cells.length },
    })
  )
