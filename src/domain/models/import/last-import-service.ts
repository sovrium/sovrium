/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What the last import left in the app, kept so that the next one can tell a
 * value the source changed from one a person changed in the app.
 *
 * One JSON Lines file per table: a header with the lists that fill it, then
 * one line per record. Each value is a pair, `[brought, left]`: what the
 * source gave, and the cell as the app stored it. The second is absent when
 * the app's own value was kept, so that nothing later mistakes that value for
 * the import's. Beside them, one file names the fields each table was filled
 * with, and holds no value: a field missing from the app now was taken out.
 *
 * It holds the values of records: it is local state, never committed. Of a
 * record the app no longer has, only the id is kept.
 */

import { parseJsonRecord } from '@/domain/kernel/format/json-text'

/** The format's name, on the first line of every file. */
export const LAST_IMPORT_FORMAT = 'sovrium-last-import'

/** One value: what the source gave, then the cell the app stored; one item alone when the app kept its own. */
export type LastValue = readonly [brought: unknown, left?: unknown]

/** One record, as the last import that touched it left it. */
export interface LastRecord {
  /** The list it came from, as {@link listKeyOf} names it; none for one added by its name alone. */
  readonly list?: string
  readonly fields: Readonly<Record<string, LastValue>>
}

/** The records of one table, by the id each is kept under. */
export type LastRecords = ReadonlyMap<string, LastRecord>

/** The last imports into one database. */
export interface LastImport {
  /** The fields each table was filled with. */
  readonly fields: Readonly<Record<string, readonly string[]>>
  readonly records: ReadonlyMap<string, LastRecords>
}

export const NO_LAST_IMPORT: LastImport = { fields: {}, records: new Map() }

/** A list of a source, as a record names the one it came from. */
export const listKeyOf = (from: string, source: string): string => `${from}\u0000${source}`

/** What an earlier import brought in one record, by field. */
export const broughtValues = (record: LastRecord | undefined): Readonly<Record<string, unknown>> =>
  Object.fromEntries(
    Object.entries(record?.fields ?? {}).map(([name, value]) => [name, value[0]] as const)
  )

const isObject = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** The records of one table, as its file. */
export const renderLastRecords = (records: LastRecords): string => {
  const lists = [...new Set([...records.values()].flatMap(({ list }) => list ?? []))]
  const at = new Map(lists.map((list, index) => [list, index] as const))
  const lines = [
    JSON.stringify({ format: LAST_IMPORT_FORMAT, version: 1, lists }),
    ...[...records].map(([id, { list, fields }]) =>
      JSON.stringify({ id, ...(list === undefined ? {} : { list: at.get(list) }), fields })
    ),
  ]
  return `${lines.join('\n')}\n`
}

/** Whether something read has the form of the values of a record. */
const isValues = (value: unknown): value is LastRecord['fields'] =>
  isObject(value) && Object.values(value).every((one) => Array.isArray(one) && one.length > 0)

const recordOf = (
  line: string,
  lists: readonly unknown[]
): readonly [string, LastRecord] | undefined => {
  const read = parseJsonRecord(line)
  const id = read?.['id']
  const fields = read?.['fields']
  if (typeof id !== 'string' || !isValues(fields)) return undefined
  const list = lists[Number(read?.['list'] ?? -1)]
  return [
    id,
    {
      ...(typeof list === 'string' ? { list } : {}),
      fields,
    },
  ]
}

/** One table's file read; nothing for one that is not whole, which is as if there were none. */
export const parseLastRecords = (text: string): LastRecords | undefined => {
  const [first = '', ...lines] = text.split('\n').filter((line) => line !== '')
  const { format, version, lists } = parseJsonRecord(first) ?? {}
  if (format !== LAST_IMPORT_FORMAT || version !== 1 || !Array.isArray(lists)) return undefined
  const records = lines.map((line) => recordOf(line, lists))
  return records.includes(undefined)
    ? undefined
    : new Map(records.filter((record) => record !== undefined))
}

/** The fields each table was filled with, as their file. */
export const renderLastFields = (tables: LastImport['fields']): string =>
  `${JSON.stringify({ format: LAST_IMPORT_FORMAT, version: 1, tables }, undefined, 2)}\n`

/** The file of the fields read; nothing for one that is not whole. */
export const parseLastFields = (text: string): LastImport['fields'] => {
  const { format, version, tables } = parseJsonRecord(text) ?? {}
  if (format !== LAST_IMPORT_FORMAT || version !== 1 || !isObject(tables)) return {}
  return Object.fromEntries(
    Object.entries(tables).flatMap(([table, fields]) =>
      Array.isArray(fields) ? [[table, fields.map(String)] as const] : []
    )
  )
}

/**
 * Whether a database holds none of the records remembered for it: it was
 * emptied, or is another one at the same address. It is judged on every table
 * together, never on one: a list a person emptied is a list she emptied.
 */
export const isEmptiedSince = (
  records: LastImport['records'],
  held: ReadonlyMap<string, ReadonlySet<string>>
): boolean => {
  const remembered = [...records].flatMap(([table, mine]) =>
    [...mine.keys()].map((id) => ({ table, id }))
  )
  return (
    remembered.length > 0 && !remembered.some(({ table, id }) => held.get(table)?.has(id) === true)
  )
}
