/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Records the app has under one id that a source now gives another.
 *
 * A company the app holds because a list of people named it is kept under that
 * name; when the list of the companies arrives, the company takes the id it
 * has there, and its details with it. A sheet first told apart by its row
 * numbers, and now by a column, is the same: each record is found by its value
 * in that column. Only one record on each side makes a match: a name two
 * records share says nothing, and both arrive as they are.
 *
 * It is told before anything else reads the app, so the rest of the import
 * sees the record under the id it now has.
 */

import { SOURCE_ID_FIELD } from './field-type-mappings'
import { broughtValues } from './last-import-service'
import { isStoredLink, linkedTableOf, type AppTable } from './match-app-service'
import { shownFieldOf, type FilledTable } from './match-linked-names-service'
import { isRowNumber, NAME_ID_PREFIX } from './match-lists-service'
import { matchKeyOf } from './match-name-service'
import type { LastImport, LastRecord, LastRecords } from './last-import-service'

type Row = Readonly<Record<string, unknown>>
type Rows = ReadonlyMap<string, readonly Row[]>

/** What the app holds and what is remembered, before and after the ids are settled. */
export interface HeldRecords {
  readonly rows: Rows
  readonly binned: Rows
  readonly last: LastImport
}

/** One record that takes another id. */
export interface Adoption {
  readonly table: string
  readonly from: string
  readonly to: string
}

/** One list that lands in the app, and the field that tells its records apart when a column does. */
export interface AdoptingList extends FilledTable {
  /** The app's field that holds the column its records are told apart by, by name. */
  readonly identifiedIn?: string
}

/** A record on either side of the match, with what it can be recognised by. */
interface Known {
  readonly id: string
  readonly keys: readonly string[]
}

const textOf = (value: unknown): string =>
  typeof value === 'string' || typeof value === 'number' ? String(value).trim() : ''

const nameKey = (value: unknown): readonly string[] => {
  const key = matchKeyOf(textOf(value))
  return key === '' ? [] : [`name ${key}`]
}

const columnKey = (field: string, value: unknown): readonly string[] =>
  textOf(value) === '' ? [] : [`${field} ${textOf(value)}`]

const idOf = (row: Row): string => String(row[SOURCE_ID_FIELD] ?? '')

/** The records of one table the app has, or had, under an id made here: a name, or a row number. */
const provisional = (
  table: AppTable,
  { rows, binned, last }: HeldRecords,
  by: { readonly names: readonly string[]; readonly columns: readonly string[] }
): readonly Known[] => {
  const past = last.records.get(table.name) ?? new Map<string, LastRecord>()
  const known = new Map(
    [...(binned.get(table.name) ?? []), ...(rows.get(table.name) ?? [])].map(
      (row) => [idOf(row), row] as const
    )
  )
  return [...new Set([...known.keys(), ...past.keys()])].flatMap((id): readonly Known[] => {
    const row = known.get(id) ?? {}
    const brought = past.has(id) ? broughtValues(past.get(id)) : undefined
    if (id.startsWith(NAME_ID_PREFIX)) {
      const shown = [row, brought ?? {}].flatMap((one) =>
        by.names.flatMap((name) => nameKey(one[name]))
      )
      return [{ id, keys: [...new Set([`name ${id.slice(NAME_ID_PREFIX.length)}`, ...shown])] }]
    }
    if (by.columns.length === 0 || !isRowNumber(id)) return []
    return [{ id, keys: by.columns.flatMap((name) => columnKey(name, (brought ?? row)[name])) }]
  })
}

const byKey = (known: readonly Known[]): ReadonlyMap<string, ReadonlySet<string>> =>
  new Map(
    [
      ...Map.groupBy(
        known.flatMap(({ id, keys }) => keys.map((key) => ({ key, id }))),
        ({ key }) => key
      ),
    ].map(([key, found]) => [key, new Set(found.map(({ id }) => id))] as const)
  )

const sharing = (
  { keys }: Known,
  index: ReadonlyMap<string, ReadonlySet<string>>
): readonly string[] => [...new Set(keys.flatMap((key) => [...(index.get(key) ?? [])]))]

/** The records of the app that take the id a source now gives them. */
export const adoptionsOf = (
  lists: readonly AdoptingList[],
  app: readonly AppTable[],
  held: HeldRecords
): readonly Adoption[] =>
  [...Map.groupBy(lists, ({ fitted }) => fitted.placed.place.target)].flatMap(([table, mine]) => {
    const names = [
      ...new Set(
        app
          .flatMap((one) => one.fields)
          .filter((field) => isStoredLink(field) && linkedTableOf(field) === table.name)
          .flatMap((link) => shownFieldOf(link, table)?.name ?? [])
      ),
    ]
    const columns = [...new Set(mine.flatMap(({ identifiedIn }) => identifiedIn ?? []))]
    const taken = new Set([
      ...(held.rows.get(table.name) ?? []).map(idOf),
      ...(held.binned.get(table.name) ?? []).map(idOf),
      ...(held.last.records.get(table.name)?.keys() ?? []),
    ])
    const arriving = mine.flatMap(({ fitted, identifiedIn }) =>
      fitted.records
        .filter(({ id }) => !taken.has(id))
        .map(({ id, values }): Known => {
          const prefix = `${fitted.placed.place.source.name}:`
          const own = id.startsWith(prefix) ? id.slice(prefix.length) : id
          return {
            id,
            keys: [
              ...names.flatMap((name) => nameKey(values[name])),
              ...(identifiedIn === undefined ? [] : columnKey(identifiedIn, own)),
            ],
          }
        })
    )
    const there = provisional(table, held, { names, columns })
    if (there.length === 0) return []
    const [arrivals, holders] = [byKey(arriving), byKey(there)]
    const byId = new Map(there.map((one) => [one.id, one] as const))
    return arriving.flatMap((one): readonly Adoption[] => {
      const [only, ...more] = sharing(one, holders)
      const holder = only === undefined ? undefined : byId.get(only)
      if (holder === undefined || more.length > 0 || sharing(holder, arrivals).length !== 1) {
        return []
      }
      return [{ table: table.name, from: holder.id, to: one.id }]
    })
  })

const renamedRows = (rows: Rows, ids: ReadonlyMap<string, ReadonlyMap<string, string>>): Rows =>
  new Map(
    [...rows].map(([table, held]) => {
      const mine = ids.get(table)
      return [
        table,
        mine === undefined
          ? held
          : held.map((row) => {
              const to = mine.get(idOf(row))
              return to === undefined ? row : { ...row, [SOURCE_ID_FIELD]: to }
            }),
      ] as const
    })
  )

const renamedRecords = (records: LastRecords, ids: ReadonlyMap<string, string>): LastRecords =>
  new Map([...records].map(([id, record]) => [ids.get(id) ?? id, record] as const))

/** The app's records, and the ones remembered, each under the id it now has. */
export const withAdoptions = (
  { rows, binned, last }: HeldRecords,
  adoptions: readonly Adoption[]
): HeldRecords => {
  const ids = new Map(
    [...Map.groupBy(adoptions, ({ table }) => table)].map(
      ([table, mine]) => [table, new Map(mine.map(({ from, to }) => [from, to] as const))] as const
    )
  )
  return {
    rows: renamedRows(rows, ids),
    binned: renamedRows(binned, ids),
    last: {
      ...last,
      records: new Map(
        [...last.records].map(([table, mine]) => {
          const renamed = ids.get(table)
          return [table, renamed === undefined ? mine : renamedRecords(mine, renamed)] as const
        })
      ),
    },
  }
}
