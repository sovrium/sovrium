/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Text in the place of a link is the name of a record: `Harbour Logistics` in
 * a list of people ties each of them to that company.
 *
 * A name is compared with the field the link shows, among the records of the
 * same import and the ones the app holds now. Found once, it is tied; found
 * nowhere, the record is added, once, with its name only, under an id made of
 * that name, so the same list imported again finds it even once renamed. A
 * name two records share ties to neither, and is kept as written. A table
 * every customer organisation shares is searched and never added to.
 *
 * A name only a deleted record has adds no second one: the record is tied to
 * it while it is in the bin, so restoring it brings the tie back, and is left
 * untied once it is gone for good.
 */

import { recordTitleFields } from '@/domain/models/app/tables/record-title-service'
import { SOURCE_ID_FIELD } from './field-type-mappings'
import { linkedTableOf, linksToSeveral, type AppField, type AppTable } from './match-app-service'
import { directoryOf, type Directory } from './match-directory-service'
import { NAME_ID_PREFIX } from './match-lists-service'
import { matchKeyOf } from './match-name-service'
import { fitValue } from './match-values-service'
import type { CanonicalField, CanonicalValue } from './canonical-base'
import type { LastImport } from './last-import-service'
import type { FittedRecord, FittedTable, TargetFilling } from './match-records-service'

type Row = Readonly<Record<string, unknown>>

/** Why a name ties to nothing: more than one record has it, its record is deleted for good, the table takes no new one, or it cannot be written there. */
export type UntiedReason = 'several' | 'deleted' | 'shared' | 'unfit'

/** One link filled from names, and what came of them. */
export interface NamedLink {
  readonly table: string
  readonly target: AppField
  readonly source: CanonicalField
  readonly to: string
  /** The records tied to the one they name. */
  readonly tied: number
  /** Among them, those tied to a record in the bin. */
  readonly tiedInBin: number
  /** The records added to `to` with only their name. */
  readonly added: number
  /** The records whose name ties to nothing, by reason. */
  readonly untied: Readonly<Partial<Record<UntiedReason, number>>>
}

/** The records one table gains by their name alone. */
export interface NamedRecords {
  readonly table: AppTable
  /** The field that holds the name. */
  readonly field: AppField
  readonly records: readonly { readonly id: string; readonly name: string }[]
}

/** A table's records with the fields that fill the app's. */
export interface FilledTable {
  readonly fitted: FittedTable
  readonly fillings: readonly TargetFilling[]
}

/** What the lookup reads. */
export interface NameLookup {
  readonly tables: readonly FilledTable[]
  readonly app: readonly AppTable[]
  /** The rows the app holds now, by table, with their `id`, `source_id` and shown field. */
  readonly held: ReadonlyMap<string, readonly Row[]>
  /** The same of the rows in the bin. */
  readonly binned?: ReadonlyMap<string, readonly Row[]>
  /** What the last imports left: a record remembered and nowhere now is deleted for good. */
  readonly last?: LastImport
  /** The tables no name may be added to: the ones every customer organisation shares. */
  readonly closed: ReadonlySet<string>
  readonly zone: string
  readonly maxLineLength?: number
}

/** The types a name can be written in, on the record a link shows. */
const NAME_TYPES: ReadonlySet<string> = new Set([
  'single-line-text',
  'long-text',
  'email',
  'url',
  'phone-number',
])

/** The field a link shows of the record it points to: the one it declares, else that record's title. */
export const shownFieldOf = (link: AppField, to: AppTable): AppField | undefined => {
  const declared = link.entry['displayField']
  const [title] = recordTitleFields(to.fields)
  const name = typeof declared === 'string' ? declared : title
  return to.fields.find((field) => field.name === name)
}

/** The sentinel table of the records a run adds by name, as the seed plan keys it. */
export const namedTableId = (table: string): string => `names\u0000${table}`

/** One link the names of a source field fill. */
interface Asked {
  readonly at: FilledTable
  readonly source: CanonicalField
  readonly target: AppField
  readonly to: AppTable
  readonly shown: AppField | undefined
}

const askedOf = ({ tables, app }: NameLookup): readonly Asked[] =>
  tables.flatMap((at) =>
    at.fillings
      .filter((filling) => filling.kind === 'name')
      .flatMap(({ target, sources }): readonly Asked[] => {
        const to = app.find((table) => table.name === linkedTableOf(target))
        const [source] = sources
        return to === undefined || source === undefined
          ? []
          : [{ at, source, target, to, shown: shownFieldOf(target, to) }]
      })
  )

type Found =
  | { readonly kind: 'tied'; readonly value: CanonicalValue; readonly inBin?: true }
  | { readonly kind: 'new'; readonly key: string }
  | { readonly kind: 'untied'; readonly reason: UntiedReason }

/** What a name found among no live record is: one deleted is not added again. */
const findDeleted = ({ inBin, gone }: Directory, key: string): Found | undefined => {
  const deleted = inBin.byName.get(key)?.[0] ?? inBin.byOldName.get(key)
  if (deleted !== undefined) return { kind: 'tied', value: deleted, inBin: true }
  return gone.has(key) ? { kind: 'untied', reason: 'deleted' } : undefined
}

/** What one name is, before any record is added. */
const find = (
  directory: Directory,
  name: string,
  may: { readonly add: boolean; readonly write: (name: string) => boolean }
): Found => {
  const key = matchKeyOf(name)
  const [first, ...more] = directory.byName.get(key) ?? []
  if (first !== undefined) {
    return more.length === 0
      ? { kind: 'tied', value: first }
      : { kind: 'untied', reason: 'several' }
  }
  const old = directory.byOldName.get(key)
  if (old !== undefined) return { kind: 'tied', value: old }
  const deleted = findDeleted(directory, key)
  if (deleted !== undefined) return deleted
  if (key === '' || !may.write(name)) return { kind: 'untied', reason: 'unfit' }
  return may.add ? { kind: 'new', key } : { kind: 'untied', reason: 'shared' }
}

/** One link with each name its source holds, found or not. */
interface Answered extends Asked {
  readonly found: ReadonlyMap<string, Found>
  /** The records the import writes: one deleted in the app adds no name, and is not counted. */
  readonly arriving: readonly FittedRecord[]
}

const idsOf = (rows: readonly Row[] | undefined): ReadonlySet<string> =>
  new Set((rows ?? []).map((row) => String(row[SOURCE_ID_FIELD] ?? '')))

/** The records of a list a person did not delete in the app. */
const arrivingOf = (
  { held, binned, last }: NameLookup,
  at: FilledTable
): readonly FittedRecord[] => {
  const { name } = at.fitted.placed.place
  const live = idsOf(held.get(name))
  const inBin = idsOf(binned?.get(name))
  const past = last?.records.get(name)
  return at.fitted.records.filter(
    ({ id }) => live.has(id) || !(inBin.has(id) || past?.has(id) === true)
  )
}

const answer = (lookup: NameLookup, asked: Asked): Answered => {
  const arriving = arrivingOf(lookup, asked.at)
  const names = new Set(arriving.flatMap((record) => record.names[asked.source.sourceId] ?? []))
  const { shown, to } = asked
  if (shown === undefined || !NAME_TYPES.has(shown.type)) {
    const unfit: Found = { kind: 'untied', reason: 'unfit' }
    return { ...asked, arriving, found: new Map([...names].map((name) => [name, unfit] as const)) }
  }
  const directory = directoryOf(lookup, { ...asked, shown })
  const may = {
    add: !lookup.closed.has(to.name),
    write: (name: string) => fitValue(shown, name, lookup).kind === 'fits',
  }
  return {
    ...asked,
    arriving,
    found: new Map([...names].map((name) => [name, find(directory, name, may)] as const)),
  }
}

/** The records each table gains, a name said several ways once, as it was first written. */
const addedRecords = (answered: readonly Answered[]): readonly NamedRecords[] =>
  [...new Set(answered.map((one) => one.to))].flatMap((table): readonly NamedRecords[] => {
    const mine = answered.filter((one) => one.to === table)
    const field = mine[0]?.shown
    const found = mine.flatMap((one) =>
      [...one.found].flatMap(([name, is]) => (is.kind === 'new' ? [[is.key, name] as const] : []))
    )
    const first = new Map(found.toReversed())
    const keys = [...new Set(found.map(([key]) => key))]
    return field === undefined || keys.length === 0
      ? []
      : [
          {
            table,
            field,
            records: keys.map((key) => ({
              id: `${NAME_ID_PREFIX}${key}`,
              name: first.get(key) ?? key,
            })),
          },
        ]
  })

/** One record's names put in one link: the value the link takes, and the text it could not. */
interface Tied {
  readonly value?: CanonicalValue
  readonly kept?: string
  readonly reason?: UntiedReason
  readonly inBin?: boolean
}

const tie = (one: Answered, record: FittedRecord): Tied => {
  const names = record.names[one.source.sourceId] ?? []
  if (names.length === 0) return {}
  if (names.length > 1 && !linksToSeveral(one.target)) {
    return { kept: names.join(', '), reason: 'unfit' }
  }
  const found = names.map((name) => ({ name, is: one.found.get(name) }))
  const values = found.flatMap(({ is }): readonly CanonicalValue[] => {
    if (is?.kind === 'tied') return [is.value]
    return is?.kind === 'new'
      ? [{ kind: 'link', table: namedTableId(one.to.name), record: `${NAME_ID_PREFIX}${is.key}` }]
      : []
  })
  const left = found.filter(({ is }) => is?.kind === 'untied')
  const reason = left.map(({ is }) => (is?.kind === 'untied' ? is.reason : undefined))[0]
  return {
    ...(values.length === 0 ? {} : { value: values as CanonicalValue }),
    ...(left.length === 0 ? {} : { kept: left.map(({ name }) => name).join(', ') }),
    ...(reason === undefined ? {} : { reason }),
    ...(found.some(({ is }) => is?.kind === 'tied' && is.inBin === true) ? { inBin: true } : {}),
  }
}

/** The names one link adds, as compared. */
const newKeys = (one: Answered): readonly string[] =>
  [...one.found.values()].flatMap((found) => (found.kind === 'new' ? [found.key] : []))

const countOf = (ties: readonly Tied[], reason: UntiedReason): number =>
  ties.filter((one) => one.reason === reason).length

const REASONS: readonly UntiedReason[] = ['several', 'deleted', 'shared', 'unfit']

/** The names of a run settled: every table with its links in place, the records added, and the counts. */
export const tieNames = (
  lookup: NameLookup
): {
  readonly tables: readonly FilledTable[]
  readonly added: readonly NamedRecords[]
  readonly links: readonly NamedLink[]
} => {
  const answered = askedOf(lookup).map((asked) => answer(lookup, asked))
  const ties = new Map(
    answered.map((one) => [one, one.at.fitted.records.map((record) => tie(one, record))] as const)
  )
  return {
    tables: lookup.tables.map((table) => {
      const mine = answered.filter((one) => one.at === table)
      if (mine.length === 0) return table
      const records = table.fitted.records.map((record, index): FittedRecord => {
        const put = mine.map((one) => ({ name: one.target.name, ...ties.get(one)?.[index] }))
        return {
          ...record,
          values: {
            ...record.values,
            ...Object.fromEntries(
              put.flatMap(({ name, value }) => (value === undefined ? [] : [[name, value]]))
            ),
          },
          kept: {
            ...record.kept,
            ...Object.fromEntries(
              put.flatMap(({ name, kept }) => (kept === undefined ? [] : [[name, kept]]))
            ),
          },
        }
      })
      return { ...table, fitted: { ...table.fitted, records } }
    }),
    added: addedRecords(answered),
    links: answered.map((one, index): NamedLink => {
      const mine = one.arriving.map((record) => tie(one, record))
      const before = new Set(
        answered.slice(0, index).flatMap((other) => (other.to === one.to ? newKeys(other) : []))
      )
      return {
        table: one.at.fitted.placed.place.name,
        target: one.target,
        source: one.source,
        to: one.to.name,
        tied: mine.filter((tied) => tied.value !== undefined).length,
        tiedInBin: mine.filter((tied) => tied.inBin === true).length,
        added: new Set(newKeys(one).filter((key) => !before.has(key))).size,
        untied: Object.fromEntries(
          REASONS.flatMap((reason) => {
            const count = countOf(mine, reason)
            return count === 0 ? [] : [[reason, count]]
          })
        ),
      }
    }),
  }
}
