/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Where the name of a record is looked up: among the records of the same
 * import, the ones the app holds, those in its bin, and the ones a person
 * deleted for good, as far as anything remembered still says their names.
 */

import { SOURCE_ID_FIELD } from './field-type-mappings'
import { broughtValues, NO_LAST_IMPORT } from './last-import-service'
import { NAME_ID_PREFIX } from './match-lists-service'
import { keepingName, matchKeyOf } from './match-name-service'
import { HELD_ROWS } from './seed-emission-service'
import type { CanonicalValue } from './canonical-base'
import type { AppField, AppTable } from './match-app-service'
import type { FilledTable, NameLookup } from './match-linked-names-service'

type Row = Readonly<Record<string, unknown>>

/** One link names fill: the list it is in, and the records it shows by a field of theirs. */
export interface AskedNames {
  readonly at: FilledTable
  readonly target: AppField
  readonly to: AppTable
  readonly shown: AppField
}

/** Everything the names of one table are found in: the shown name as compared, and the records having it. */
export interface Directory {
  readonly byName: ReadonlyMap<string, readonly CanonicalValue[]>
  /** The rows an earlier import added by a name, by that name, whatever they are called now. */
  readonly byOldName: ReadonlyMap<string, CanonicalValue>
  /** The same two, of the rows in the bin. */
  readonly inBin: Pick<Directory, 'byName' | 'byOldName'>
  /** The names of the records deleted for good, and the ones already kept as written. */
  readonly gone: ReadonlySet<string>
}

/** A row the app already holds, as a link the seed writes by its database id. */
const heldRow = (row: Row): CanonicalValue => ({
  kind: 'link',
  table: HELD_ROWS,
  record: String(row['id']),
})

const grouped = (
  entries: readonly (readonly [string, CanonicalValue])[]
): ReadonlyMap<string, readonly CanonicalValue[]> =>
  new Map(
    [...Map.groupBy(entries, ([key]) => key)].map(
      ([key, found]) => [key, found.map(([, value]) => value)] as const
    )
  )

/** A shown value in the form names are compared in; nothing for one that is no text. */
const keyed = (value: unknown): string =>
  typeof value === 'string' || typeof value === 'number' ? matchKeyOf(String(value)) : ''

type Entries = readonly (readonly [string, CanonicalValue])[]

/** The rows of one table by the name they show, and by the one they were added under. */
const namesOfRows = (rows: readonly Row[], shown: AppField) => ({
  shown: rows.map((row) => [keyed(row[shown.name]), heldRow(row)] as const) satisfies Entries,
  old: rows.flatMap((row) => {
    const id = String(row[SOURCE_ID_FIELD] ?? '')
    return id.startsWith(NAME_ID_PREFIX)
      ? [[id.slice(NAME_ID_PREFIX.length), heldRow(row)] as const]
      : []
  }) satisfies Entries,
})

const named = (entries: Entries): Directory['byName'] =>
  grouped(entries.filter(([key]) => key !== ''))

/** The names of the records deleted for good, as far as anything remembered still says them. */
const goneNames = (
  lookup: NameLookup,
  { to, shown, at, target }: AskedNames,
  gone: ReadonlySet<string>
): ReadonlySet<string> => {
  const { last = NO_LAST_IMPORT } = lookup
  const mine = last.records.get(to.name) ?? new Map<string, never>()
  const deleted = [...gone].flatMap((id) => [
    id.startsWith(NAME_ID_PREFIX) ? id.slice(NAME_ID_PREFIX.length) : '',
    keyed(broughtValues(mine.get(id))[shown.name]),
  ])
  // Once tied to nothing and kept as written, a name is not added by a later import either.
  const keptIn = keepingName(target)
  const kept = [...(last.records.get(at.fitted.placed.place.name)?.values() ?? [])].map((record) =>
    keyed(broughtValues(record)[keptIn])
  )
  return new Set([...deleted, ...kept].filter((key) => key !== ''))
}

/** Everything the names one link holds are looked up in. */
export const directoryOf = (lookup: NameLookup, asked: AskedNames): Directory => {
  const { to, shown } = asked
  const { binned, last = NO_LAST_IMPORT } = lookup
  const present = [...(lookup.held.get(to.name) ?? []), ...(binned?.get(to.name) ?? [])]
  const there = new Set(present.map((row) => String(row[SOURCE_ID_FIELD] ?? '')))
  const gone = new Set(
    [...(last.records.get(to.name)?.keys() ?? [])].filter((id) => !there.has(id))
  )
  const arriving = lookup.tables
    .filter(({ fitted }) => fitted.placed.place.name === to.name)
    .flatMap(({ fitted }) =>
      fitted.records.map((record) => ({ record, table: fitted.placed.place.source.sourceId }))
    )
  const ids = new Set(arriving.map(({ record }) => record.id))
  const others = (rows: readonly Row[] | undefined) =>
    namesOfRows(
      (rows ?? []).filter((row) => !ids.has(String(row[SOURCE_ID_FIELD] ?? ''))),
      shown
    )
  const [live, bin] = [others(lookup.held.get(to.name)), others(binned?.get(to.name))]
  const deleted = new Set((binned?.get(to.name) ?? []).map((row) => String(row[SOURCE_ID_FIELD])))
  const imported = (kept: (id: string) => boolean): Entries =>
    arriving
      .filter(({ record }) => !gone.has(record.id) && kept(record.id))
      .map(({ record, table }) => [
        keyed(record.values[shown.name]),
        { kind: 'link', table, record: record.id },
      ])
  return {
    byName: named([...imported((id) => !deleted.has(id)), ...live.shown]),
    byOldName: new Map(live.old),
    inBin: {
      byName: named([...imported((id) => deleted.has(id)), ...bin.shown]),
      byOldName: new Map(bin.old),
    },
    gone: goneNames(lookup, asked, gone),
  }
}
