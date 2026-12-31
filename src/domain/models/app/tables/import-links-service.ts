/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a name written in the place of a link becomes, in an import.
 *
 * A cell is one name, or several where the link takes several
 * (`import-several-names-service`). A name ties the row to the one record of
 * that name; two
 * records of that name tie nothing; a name nobody has adds the record, once,
 * when the reader may add it by its name alone. A text that is no name but the
 * id of a record still ties to it, and one written as an id that ties to none
 * adds nothing.
 *
 * Pure: who has a name is read beforehand, among what the reader may read.
 */

import { severalNamesIn } from './import-several-names-service'
import { recordTitleFields } from './record-title-service'
import { findTableByName } from './table-lookup-service'
import type { App, Table } from '@/domain/models/app'

type Row = Readonly<Record<string, unknown>>

/** A relationship field a file can fill with names. */
export interface ImportedLink {
  readonly field: string
  readonly relatedTable: string
  /** Whether the field holds a list of records. */
  readonly many: boolean
  /** The fields naming a record of the related table: the one the link shows, else its title's. */
  readonly shownFields: readonly string[]
}

interface LinkEntry {
  readonly name: string
  readonly type: string
  readonly relatedTable?: unknown
  readonly relationType?: unknown
  readonly relatedField?: unknown
  readonly displayField?: unknown
}

/**
 * The links of `tableName` a name can fill. A one-to-many holds nothing, and a
 * link naming its target by another column than its id is filled with that
 * column's value.
 */
export const importedLinksOf = (app: App, tableName: string): readonly ImportedLink[] => {
  const fields: readonly LinkEntry[] = findTableByName(app.tables, tableName)?.fields ?? []
  return fields.flatMap((field) => {
    const { relatedTable, relationType, relatedField, displayField } = field
    if (field.type !== 'relationship' || typeof relatedTable !== 'string') return []
    if (relationType === 'one-to-many') return []
    if (typeof relatedField === 'string' && relatedField !== 'id') return []
    const related = findTableByName(app.tables, relatedTable)
    if (related === undefined) return []
    const shownFields =
      typeof displayField === 'string' ? [displayField] : recordTitleFields(related.fields)
    return [{ field: field.name, relatedTable, many: relationType === 'many-to-many', shownFields }]
  })
}

/** The types a name can be written in. */
const NAME_TYPES: ReadonlySet<string> = new Set([
  'single-line-text',
  'long-text',
  'email',
  'url',
  'phone-number',
])

/** The field a record added by its name receives it in, or `undefined` when none takes a text. */
export const nameFieldOf = (
  related: Table | undefined,
  shownFields: readonly string[]
): string | undefined => {
  const [shown] = shownFields
  const field = related?.fields.find((candidate) => candidate.name === shown)
  return field !== undefined && NAME_TYPES.has(field.type) ? field.name : undefined
}

/** The text a row gives in the place of a link, or `undefined` for an id, a list or nothing. */
export const nameIn = (row: Row, field: string): string | undefined => {
  const value = row[field]
  if (typeof value !== 'string') return undefined
  const text = value.trim()
  return text === '' ? undefined : text
}

export type RecordKey = string | number

/** Why a name ties to nothing. */
export interface Untied {
  readonly reason: 'several' | 'not-allowed' | 'missing-field' | 'not-tied'
  readonly count?: number
  readonly missing?: readonly string[]
}

/** What one name ties to: a record, another row of the file, a record to add, or nothing. */
export type NameVerdict =
  | { readonly kind: 'record'; readonly id: RecordKey }
  | { readonly kind: 'row'; readonly row: number }
  | { readonly kind: 'new'; readonly key: string }
  | { readonly kind: 'untied'; readonly why: Untied }

/** What is known of the names one link was given. */
export interface NamesFound {
  /** By compared name: how many records have it, the first of them, and how that one writes it. */
  readonly holders: ReadonlyMap<
    string,
    { readonly total: number; readonly id: RecordKey; readonly written?: string }
  >
  /** By text: the record whose id it is. */
  readonly ids: ReadonlyMap<string, RecordKey>
  /** Whether a text, as written, is an id of the linked table, whoever holds it. */
  readonly writtenAsId: (text: string) => boolean
  /** Why a name nobody has is not added, by compared name; absent when it is. */
  readonly refused: ReadonlyMap<string, Untied>
}

/**
 * The names a cell gives to `link`, read among the ones `known`: of the
 * records, and, for a link from a table to itself, of the rows of the file.
 */
export const namesGiven = (
  keyOf: (text: string) => string,
  link: ImportedLink,
  cell: string,
  known: Pick<NamesFound, 'holders'> & {
    /** The name of the row that goes by a compared name, as the row writes it. */
    readonly rowNamed?: (key: string) => string | undefined
  }
): readonly string[] => {
  if (!link.many) return [cell]
  const writtenBy = (name: string): string | undefined => {
    const key = keyOf(name)
    if (key === '') return undefined
    const holder = known.holders.get(key)
    return holder === undefined ? known.rowNamed?.(key) : (holder.written ?? name)
  }
  return severalNamesIn({ keyOf, writtenBy }, cell)
}

const untied = (why: Untied): NameVerdict => ({ kind: 'untied', why })

/** What a text nobody goes by ties to: the record whose id it is, else, unless it is an id, one to add. */
const judgeUnknown = (key: string, text: string, found: NamesFound): NameVerdict => {
  const id = found.ids.get(text)
  if (id !== undefined) return { kind: 'record', id }
  if (key === '' || found.writtenAsId(text)) return untied({ reason: 'not-tied' })
  const why = found.refused.get(key)
  return why === undefined ? { kind: 'new', key } : untied(why)
}

/**
 * What `text` ties to. `rowsNamed` are the rows of the file that will be new
 * records of that name, for a link from a table to itself.
 */
export const judgeName = (
  keyOf: (text: string) => string,
  text: string,
  found: NamesFound,
  rowsNamed: readonly number[] = []
): NameVerdict => {
  const key = keyOf(text)
  if (key === '') return judgeUnknown(key, text, found)
  const holder = found.holders.get(key)
  const count = (holder?.total ?? 0) + rowsNamed.length
  if (count > 1) return untied({ reason: 'several', count })
  if (holder !== undefined && holder.total > 0) return { kind: 'record', id: holder.id }
  const [row] = rowsNamed
  return row === undefined ? judgeUnknown(key, text, found) : { kind: 'row', row }
}

/* eslint-disable functional/no-expression-statements, functional/immutable-data, functional/no-loop-statements, functional/no-let, functional/prefer-immutable-types, no-restricted-syntax -- two walks over a file of up to 50,000 rows, with state local to each: a copy per row would cost the square of the file */

/**
 * The rows whose chain of links comes back to themselves: a person who manages
 * her own manager. Each row names at most one other.
 */
export const loopingRows = (namedBy: ReadonlyMap<number, number>): ReadonlySet<number> => {
  const settled = new Set<number>()
  const looping = new Set<number>()
  for (const start of namedBy.keys()) {
    const path: number[] = []
    const onPath = new Set<number>()
    let row: number | undefined = start
    while (row !== undefined && !settled.has(row) && !onPath.has(row)) {
      path.push(row)
      onPath.add(row)
      row = namedBy.get(row)
    }
    if (row !== undefined && onPath.has(row)) {
      for (const each of path.slice(path.indexOf(row))) looping.add(each)
    }
    for (const each of path) settled.add(each)
  }
  return looping
}

/** The order rows that name each other are written in. */
export interface NamingOrder {
  /** Every row, in the file's order but each after the rows it names. */
  readonly ordered: readonly number[]
  /** How many rows must be written one after the other before each: 0 for a row naming none. */
  readonly depth: ReadonlyMap<number, number>
  /** The names that would close a circle through several links, by row: no order satisfies them. */
  readonly closing: ReadonlyMap<number, ReadonlySet<number>>
}

/** Order `rows` so that each stands after the rows it names. */
export const namingOrder = (
  rows: readonly number[],
  namesOf: (row: number) => readonly number[]
): NamingOrder => {
  const kept = new Set(rows)
  const depth = new Map<number, number>()
  const closing = new Map<number, ReadonlySet<number>>()
  const open = new Set<number>()
  const ordered: number[] = []
  const stack: { readonly row: number; readonly named: readonly number[]; next: number }[] = []
  const enter = (row: number): void => {
    if (depth.has(row) || open.has(row) || !kept.has(row)) return
    open.add(row)
    stack.push({ row, named: namesOf(row), next: 0 })
  }
  for (const start of rows) {
    enter(start)
    while (stack.length > 0) {
      const { row, named, next } = stack.at(-1)!
      const name = named[next]
      stack.at(-1)!.next += 1
      if (name === undefined) {
        const before = named.flatMap((each) => (depth.has(each) ? [depth.get(each)! + 1] : [0]))
        depth.set(
          row,
          before.reduce((deepest, each) => Math.max(deepest, each), 0)
        )
        open.delete(row)
        ordered.push(row)
        stack.pop()
      } else if (open.has(name)) {
        closing.set(row, new Set([...(closing.get(row) ?? []), name]))
      } else {
        enter(name)
      }
    }
  }
  return { ordered, depth, closing }
}
/* eslint-enable functional/no-expression-statements, functional/immutable-data, functional/no-loop-statements, functional/no-let, functional/prefer-immutable-types, no-restricted-syntax -- end of the two walks */
