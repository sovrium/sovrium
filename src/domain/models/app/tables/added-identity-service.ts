/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The number (`id`) and the stored name (`name`) the engine gives a detail or
 * a kind of thing it adds to an app, so that what is added starts empty.
 *
 * The database follows a detail through a change of name by its number, and
 * keeps the history of a kind of thing under its name. What is added is new, so
 * it takes a number and a name nothing before it had:
 *
 * - **The number** is a digest of the app as read, of the place the addition
 *   goes in and of its final stored name, brought between
 *   {@link ADDED_NUMBER_MIN} and {@link ADDED_NUMBER_MAX}, the next free one when
 *   the file already uses it. No clock and no randomness: a change shown to a
 *   person is planned again after their yes and must give the same bytes, on
 *   any machine and in any process.
 * - **The name** is the plain one when neither the file nor the app's database
 *   holds it, else `note_2`, `note_3`… For a kind of thing, a name the app ever
 *   used is taken too. With a database that is set but cannot be read, the
 *   name carries its number (`note_1734502817`).
 *
 * The versions of the app's file the project saved count as the database does,
 * whether it can be read or not: a name or a number one of them holds is taken,
 * and the latest one is part of the digest, so the same file read at two moments
 * gives two numbers. A kind of thing is looked for under every name it had: its
 * own, and those recorded under the number the file writes for it.
 *
 * A number or a name a person writes by hand never comes through here.
 */

import { createHash } from 'node:crypto'
import { sanitizeTableName } from '@/domain/kernel/sql/table-naming'
import { INTRINSIC_TABLE_COLUMNS } from './system-fields'
import { autoGenerateTableIds } from './table-transforms-service'

/** The lowest number the engine gives what it adds: far above any counted by hand. */
export const ADDED_NUMBER_MIN = 1_000_000_000

/** The highest one: the largest 32-bit whole number. */
export const ADDED_NUMBER_MAX = 2_147_483_647

/** The longest stored name, its suffix included. */
const STORED_NAME_MAX = 63

/** One entry of `tables[]` or `fields[]`, as parsed. */
export type WrittenEntry = Readonly<Record<string, unknown>>

/** What the saved versions of the app's file hold. */
export interface SavedVersions {
  /** The `tables[]` of each version, as parsed. */
  readonly versions: ReadonlyArray<readonly WrittenEntry[]>
  /** The latest version, by its name in the history. */
  readonly latest: string
}

/** A table as a migration of the app recorded it: its name, and its number as text. */
export interface RecordedTable {
  readonly name: string
  readonly number?: string | undefined
}

/** The names the app's database holds, and what its saved versions do, as read before something is added. */
export type StoredNames = HeldNames & { readonly saved?: SavedVersions | undefined }

type HeldNames =
  /** The app has no database yet. */
  | { readonly kind: 'none' }
  /** The app has one, which could not be read. */
  | { readonly kind: 'unread' }
  | {
      readonly kind: 'read'
      /** Each table and view, with the columns it stores (none for a view). */
      readonly relations: ReadonlyMap<string, readonly string[]>
      /** Every name and number a table of the app was ever recorded under. */
      readonly recordedTables: readonly RecordedTable[]
    }

/** The app something is added to. */
export interface AddedInto {
  /** The app as read, in one canonical spelling: the layout of its file is not in it. */
  readonly app: string
  /** Its `tables[]` as parsed. */
  readonly tables: readonly WrittenEntry[]
  readonly stored: StoredNames
  /** Tables the same run adds beside these ones: their names and numbers are used. */
  readonly alongside?: readonly WrittenEntry[]
  /** Other names no table added may take: the app's pages, for an import that adds one per table. */
  readonly reserved?: ReadonlySet<string>
}

/** What the engine gives one addition. */
export interface AddedIdentity {
  readonly id: number
  readonly name: string
}

/** What the engine gives a table an import adds, and the plain name its source gives it. */
export interface ImportedIdentity extends AddedIdentity {
  readonly plain: string
}

/** The first keys of an imported table: stored under another name than its own, it is still shown as `shown`. */
export const importedTableKeys = ({ id, name, plain }: ImportedIdentity, shown: string) => ({
  id,
  name,
  ...(name === plain ? {} : { labelPlural: shown }),
})

/**
 * The numbers `entries` use once decoded: the ones written, and the ones the
 * decode gives the entries that write none (fields and tables alike: the
 * highest written, plus one, in list order).
 */
export const usedNumbers = (entries: readonly WrittenEntry[]): ReadonlySet<number> =>
  new Set(autoGenerateTableIds(entries).flatMap(({ id }) => (typeof id === 'number' ? [id] : [])))

const SPAN = ADDED_NUMBER_MAX - ADDED_NUMBER_MIN + 1

/** Where an addition goes, as its number is worked out from it. */
interface NumberedPlace {
  readonly app: string
  /** `tables`, or the table a field goes in and the names it held; then the latest saved version. */
  readonly within: readonly string[]
  readonly used: ReadonlySet<number>
}

/** The number of what is added as `name`: a digest, or the next one free. */
export const addedNumber = ({ app, within, used }: NumberedPlace, name: string): number => {
  const digest = createHash('sha256')
    .update(JSON.stringify([app, ...within, name]))
    .digest()
  const first = digest.readUIntBE(0, 6) % SPAN
  const numberAt = (offset: number): number => ADDED_NUMBER_MIN + ((first + offset) % SPAN)
  const offset = Array.from({ length: used.size + 1 }, (_, step) => step).find(
    (step) => !used.has(numberAt(step))
  )
  return numberAt(offset ?? 0)
}

/** `name` ending with `suffix`, cut before it to stay a name a database accepts. */
const suffixed = (name: string, suffix: string): string =>
  `${name.slice(0, STORED_NAME_MAX - suffix.length).replace(/_+$/, '')}${suffix}`

/** `note`, then `note_2`, `note_3`… : the first one nothing holds. */
const freeName = (plain: string, isUsed: (name: string) => boolean): string => {
  const next = (count: number): string => {
    const candidate = suffixed(plain, count === 1 ? '' : `_${String(count)}`)
    return isUsed(candidate) ? next(count + 1) : candidate
  }
  return next(1)
}

const nameOf = (entry: WrittenEntry): string =>
  typeof entry['name'] === 'string' ? entry['name'] : ''

/** The name the database stores a table under. */
const storedTableOf = (table: WrittenEntry): string => sanitizeTableName(nameOf(table))

const fieldsOf = (table: WrittenEntry | undefined): readonly WrittenEntry[] =>
  Array.isArray(table?.['fields'])
    ? table['fields'].filter(
        (field): field is WrittenEntry => typeof field === 'object' && field !== null
      )
    : []

/** The table a view-backed table keeps its rows in. */
const baseOf = (relation: string): string => `${relation}_base`

/** The tables of each saved version, each with the number that version gives it. */
const savedTablesOf = ({ saved }: StoredNames) =>
  (saved?.versions ?? []).flatMap((tables) => {
    const numbers = autoGenerateTableIds(tables).map(({ id }) => id)
    return tables.map((table, index) => ({ table, number: numbers[index] }))
  })

/** Every table a migration or a saved version recorded, by its stored name. */
const recordedTablesOf = (stored: StoredNames): readonly RecordedTable[] => [
  ...(stored.kind === 'read' ? stored.recordedTables : []).map(({ name, number }) => ({
    name: sanitizeTableName(name),
    number,
  })),
  ...savedTablesOf(stored).map(({ table, number }) => ({
    name: storedTableOf(table),
    number: String(number),
  })),
]

/**
 * The names the table `name` of the app was stored under: its own, and those
 * recorded under the number the file writes for it, but for the ones another
 * table of the file has now.
 */
const namesOfTable = ({ tables, stored }: AddedInto, name: string): ReadonlySet<string> => {
  const own = sanitizeTableName(name)
  const written = tables.find((entry) => nameOf(entry) === name)?.['id']
  const others = new Set(tables.map(storedTableOf))
  return new Set([
    own,
    ...recordedTablesOf(stored)
      .filter((table) => written !== undefined && table.number === String(written))
      .map((table) => table.name)
      .filter((former) => !others.has(former)),
  ])
}

/** What a table held under each of its names, in the database and in the saved versions. */
const heldByTable = (
  into: AddedInto,
  name: string
): { readonly names: ReadonlySet<string>; readonly numbers: ReadonlySet<number> } => {
  const { stored } = into
  const known = namesOfTable(into, name)
  const columns =
    stored.kind === 'read'
      ? [...known]
          .flatMap((table) => [table, baseOf(table)])
          .flatMap((relation) => stored.relations.get(relation) ?? [])
      : []
  const saved = savedTablesOf(stored)
    .filter(({ table }) => known.has(storedTableOf(table)))
    .map(({ table }) => fieldsOf(table))
  // The columns every table has by itself are left out: a detail of that name is that very column.
  const own: ReadonlySet<string> = new Set(INTRINSIC_TABLE_COLUMNS)
  return {
    names: new Set(
      [...columns, ...saved.flat().map(nameOf)]
        .map((column) => column.toLowerCase())
        .filter((column) => column !== '' && !own.has(column))
    ),
    numbers: new Set(saved.flatMap((fields) => [...usedNumbers(fields)])),
  }
}

/** Whether the database holds, or the app ever used, a table stored as `name`. */
const isStoredTable = (stored: StoredNames): ((name: string) => boolean) => {
  const relations = stored.kind === 'read' ? [...stored.relations.keys()] : []
  const known = new Set([
    ...relations.map((name) => name.toLowerCase()),
    ...recordedTablesOf(stored).map(({ name }) => name),
  ])
  return (name) => known.has(name) || known.has(baseOf(name))
}

/** The latest saved version, as it goes in a digest. */
const latestOf = ({ saved }: StoredNames): readonly string[] =>
  saved === undefined ? [] : [saved.latest]

/** Where one more field of the table `table` goes, and the names it cannot take. */
const fieldPlaceOf = (
  into: AddedInto,
  table: string
): { readonly place: NumberedPlace; readonly names: ReadonlySet<string> } => {
  const fields = fieldsOf(into.tables.find((entry) => nameOf(entry) === table))
  const held = heldByTable(into, table)
  return {
    place: {
      app: into.app,
      // The file can come back to an earlier text: what was held since then tells the two apart.
      within: ['tables', table, 'fields', ...[...held.names].toSorted(), ...latestOf(into.stored)],
      used: new Set([...usedNumbers(fields), ...held.numbers]),
    },
    names: new Set([...fields.map(nameOf), ...held.names]),
  }
}

/** The number and the stored name of one more field, said as `plain`, on the table `table`. */
export const identityOfAddedField = (
  into: AddedInto,
  table: string,
  plain: string
): AddedIdentity => {
  const { place, names } = fieldPlaceOf(into, table)
  if (into.stored.kind === 'unread') {
    const id = addedNumber(place, plain)
    return { id, name: suffixed(plain, `_${String(id)}`) }
  }
  const name = freeName(plain, (candidate) => names.has(candidate))
  return { id: addedNumber(place, name), name }
}

/**
 * The stored names of the fields an import adds to the table `table`, in order:
 * each free there, and none the same as another or as one of `taken`.
 */
export const namesOfAddedFields = (
  into: AddedInto,
  table: string,
  plains: readonly string[],
  taken: ReadonlySet<string> = new Set()
): readonly string[] => {
  const { place, names } = fieldPlaceOf(into, table)
  return plains.reduce<readonly string[]>((given, plain, index) => {
    const others = plains.filter((_, position) => position !== index)
    const used = new Set([...names, ...taken, ...others, ...given])
    const base =
      into.stored.kind === 'unread'
        ? suffixed(plain, `_${String(addedNumber(place, plain))}`)
        : plain
    return [...given, freeName(base, (candidate) => used.has(candidate))]
  }, [])
}

/** The numbers of the fields an import adds to the table `table` under `names`, in order. */
export const numbersOfAddedFields = (
  into: AddedInto,
  table: string,
  names: readonly string[]
): readonly number[] => {
  const { place } = fieldPlaceOf(into, table)
  return names.reduce<readonly number[]>(
    (given, name) => [
      ...given,
      addedNumber({ ...place, used: new Set([...place.used, ...given]) }, name),
    ],
    []
  )
}

/** Give each of `plains` its identity, in order, none sharing a number or a name with another. */
const identifyEach = (
  into: AddedInto,
  plains: readonly string[],
  named: (plain: string, taken: ReadonlySet<string>) => string | undefined
): readonly AddedIdentity[] => {
  const beside = into.alongside ?? []
  const besideNames = [...beside.map(storedTableOf), ...(into.reserved ?? [])]
  const recorded = recordedTablesOf(into.stored).map(({ number }) => Number(number))
  const used = new Set([...usedNumbers([...into.tables, ...beside]), ...recorded])
  return plains.reduce<readonly AddedIdentity[]>((given, plain, index) => {
    const place: NumberedPlace = {
      app: into.app,
      within: ['tables', ...latestOf(into.stored)],
      used: new Set([...used, ...given.map((one) => one.id)]),
    }
    const others = plains.filter((_, position) => position !== index)
    const taken = new Set([...besideNames, ...others, ...given.map((one) => one.name)])
    const name = named(plain, taken)
    if (name !== undefined) return [...given, { id: addedNumber(place, name), name }]
    const id = addedNumber(place, plain)
    return [...given, { id, name: suffixed(plain, `_${String(id)}`) }]
  }, [])
}

/** The numbers and stored names of the tables one operation adds, said as `plains`. */
export const identitiesOfAddedTables = (
  into: AddedInto,
  plains: readonly string[]
): readonly AddedIdentity[] => {
  const written = new Set(into.tables.map(storedTableOf))
  const isStored = isStoredTable(into.stored)
  return identifyEach(into, plains, (plain, taken) =>
    into.stored.kind === 'unread'
      ? undefined
      : freeName(plain, (name) => written.has(name) || taken.has(name) || isStored(name))
  )
}

/**
 * The numbers and stored names of the tables an import adds. Importing the same
 * source again finds the tables the first run wrote: a name the file already
 * holds is kept, and the import then compares the two or refuses the clash.
 */
export const identitiesOfImportedTables = (
  into: AddedInto,
  plains: readonly string[]
): readonly ImportedIdentity[] => {
  const written = new Set(into.tables.flatMap((table) => [nameOf(table), storedTableOf(table)]))
  const isStored = isStoredTable(into.stored)
  /** The name an earlier run gave `plain` while the database could not be read. */
  const numberedBefore = (plain: string): string | undefined =>
    into.tables
      .filter((table) => nameOf(table) === suffixed(plain, `_${String(table['id'])}`))
      .map(nameOf)[0]
  const identities = identifyEach(into, plains, (plain, taken) => {
    const before = written.has(plain) ? plain : numberedBefore(plain)
    if (before !== undefined && !taken.has(before)) return before
    return into.stored.kind === 'unread'
      ? undefined
      : freeName(plain, (name) => taken.has(name) || (!written.has(name) && isStored(name)))
  })
  return identities.map((identity, index) => ({ ...identity, plain: plains[index] ?? '' }))
}
