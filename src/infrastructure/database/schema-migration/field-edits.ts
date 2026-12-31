/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What an edit of the files did to the fields of each table: renamed, removed
 * or added, for a step that carries what is kept under a field's name
 * (`field-activity-entries.ts`). Pure: read from the files last applied and
 * the ones applied now, never from the database.
 */

import {
  AUTHORSHIP_TABLE_COLUMNS,
  INTRINSIC_TABLE_COLUMNS,
} from '@/domain/models/app/tables/system-fields'
import { isPhysicalColumnField } from '../sql/sql-field-predicates'
import { detectFieldNameChanges, detectTableRenames } from './rename-detection'
import type { Table } from '@/domain/models/app/tables'
import type { AuthoredTableIds } from '@/domain/models/app/tables/authored-table-ids-service'

type Field = Table['fields'][number]

/** The schema the previous migration stored, as the rename detection reads it. */
export type PreviousSchema = { readonly tables: readonly object[] } | undefined

/** What an edit did to the fields of one table the previous files declared too. */
export interface FieldEdit {
  readonly table: Table
  /** `[from, to]`, each field that changed name. */
  readonly renamed: ReadonlyArray<readonly [string, string]>
  /** The names the previous files declared and nothing declares today, and the replaced ones. */
  readonly removed: readonly string[]
  /** The fields, stored or computed, the previous files did not declare under any name, and the replaced ones. */
  readonly added: readonly string[]
}

/** The columns the engine keeps on every record: no edit of the fields takes them away. */
const ENGINE_COLUMNS: ReadonlySet<string> = new Set([
  ...INTRINSIC_TABLE_COLUMNS,
  ...AUTHORSHIP_TABLE_COLUMNS,
])

type Renames = ReadonlyMap<string, string>
type Definition = Readonly<Record<string, unknown>>

/** A field as its keys, whatever its type: the comparison reads every one of them. */
const definitionOf = (field: Field): Definition => ({ ...field })

/** The keys of a computed field that say how it reads: its words, and how its value is shown. */
const DISPLAY_KEYS: ReadonlySet<string> = new Set([
  'name',
  'label',
  'description',
  'format',
  'currency',
  'precision',
  'symbolPosition',
  'negativeFormat',
  'thousandsSeparator',
])

/** The keys of a computed field that name fields of its own table. */
const OWN_FIELD_KEYS: ReadonlySet<string> = new Set(['relationshipField', 'formula'])

/** The keys of a computed field that name fields of the table it is linked to. */
const LINKED_FIELD_KEYS: ReadonlySet<string> = new Set([
  'relatedField',
  'filters',
  'foreignKey',
  'reciprocalField',
  'displayField',
])

/** The renames one edit made, as a field's definition may name them. */
interface RenamesInScope {
  readonly own: Renames
  readonly linked: Renames
  readonly tables: Renames
}

/** Whether `is` reads as `was` once the names of `renames` are changed, whole words at a time. */
const sameButForNames = (was: unknown, is: unknown, renames: Renames): boolean => {
  if (typeof was === 'string' && typeof is === 'string') {
    const [before, after] = [was, is].map((text) => text.split(/(\w+)/))
    return (
      before!.length === after!.length &&
      before!.every((word, index) => word === after![index] || renames.get(word) === after![index])
    )
  }
  if (typeof was !== 'object' || typeof is !== 'object' || was === null || is === null) {
    return Object.is(was, is)
  }
  const [before, after] = [was as Definition, is as Definition]
  return (
    Array.isArray(was) === Array.isArray(is) &&
    Object.keys({ ...before, ...after }).every((key) =>
      sameButForNames(before[key], after[key], renames)
    )
  )
}

/** Whether two definitions of a field work out the same thing, but for the names the edit changed. */
const worksOutTheSame = (was: Field, is: Field, renames: RenamesInScope): boolean => {
  const [before, after] = [definitionOf(was), definitionOf(is)]
  const renamesOf = (key: string): Renames => {
    if (OWN_FIELD_KEYS.has(key)) return renames.own
    if (LINKED_FIELD_KEYS.has(key)) return renames.linked
    return key === 'relatedTable' ? renames.tables : new Map()
  }
  return Object.keys({ ...before, ...after })
    .filter((key) => !DISPLAY_KEYS.has(key))
    .every((key) => sameButForNames(before[key], after[key], renamesOf(key)))
}

/** The table a computed field reads through its link, by the name the previous files gave it. */
const linkedTableOf = (field: Field, previous: readonly Field[]): unknown => {
  const definition = definitionOf(field)
  if (field.type === 'relationship') return definition['relatedTable']
  const link = previous.find((candidate) => candidate.name === definition['relationshipField'])
  return link === undefined ? undefined : definitionOf(link)['relatedTable']
}

type ComputedRename = readonly [was: Field, is: Field]

/**
 * The renames of the fields that have no column: `detectFieldNameChanges` reads
 * stored fields only, since it plans a `RENAME COLUMN`. Both names must agree,
 * as there: the old one has left the files, the new one was not in them.
 *
 * A computed field may read another renamed in the same edit, so they are
 * judged together: every candidate is taken as renamed, and those that then
 * work out another thing are put aside until none does.
 */
const computedFieldRenames = (
  previous: readonly Field[],
  current: readonly Field[],
  scopeOf: (was: Field, own: Renames) => RenamesInScope,
  stored: Renames
): ReadonlyArray<readonly [string, string]> => {
  const previousNames = new Set(previous.map((field) => field.name))
  const currentNames = new Set(current.map((field) => field.name))
  const computed = previous.filter(
    (field) => !isPhysicalColumnField(field, previous) && !currentNames.has(field.name)
  )
  const candidates = current
    .filter((field) => !isPhysicalColumnField(field, current) && !previousNames.has(field.name))
    .flatMap((is): readonly ComputedRename[] => {
      const was = computed.find((candidate) => candidate.id === is.id)
      return was === undefined ? [] : [[was, is]]
    })
  const settle = (kept: readonly ComputedRename[]): readonly ComputedRename[] => {
    const own = new Map([...stored, ...kept.map(([was, is]) => [was.name, is.name] as const)])
    const same = kept.filter(([was, is]) => worksOutTheSame(was, is, scopeOf(was, own)))
    return same.length === kept.length ? same : settle(same)
  }
  return settle(candidates).map(([was, is]) => [was.name, is.name])
}

/**
 * Whether people write the field's value and a column keeps it. A formula is
 * worked out even when a column holds its result, so the two of them are never
 * the same field, under one name or two.
 */
const isWritten = (field: Field, fields: readonly Field[]): boolean =>
  field.type !== 'formula' && isPhysicalColumnField(field, fields)

/** Each field of a table by its name: whether it is written ({@link isWritten}). */
const writtenByName = (fields: readonly Field[]): ReadonlyMap<string, boolean> =>
  new Map(fields.map((field) => [field.name, isWritten(field, fields)]))

/** The fields the previous files declared for a table, or `undefined` when they did not declare it. */
const previousFieldsOf = (
  previousSchema: PreviousSchema,
  tableName: string
): readonly Field[] | undefined => {
  const previous = previousSchema?.tables.find(
    (table) => 'name' in table && table.name === tableName
  ) as { readonly fields?: readonly Field[] } | undefined
  return previous === undefined ? undefined : (previous.fields ?? [])
}

/**
 * What the edit did to the fields of each table, for the tables whose fields
 * changed: a table renamed under its `id` is compared with what it declared
 * under its previous name, and a table the previous files did not declare is
 * left out.
 *
 * A stored field is renamed only when the migration renames its column, asked
 * for the same way (`column-change-plan.ts`): by the table's name today. In a
 * table renamed by the same edit it renames none, so a field there under
 * another name is one removed and one added. So are a written field and a
 * computed one in its place, or the reverse, under the same name or a new one.
 * A computed field that reads such a field still follows its name, so it is
 * compared with every name that changed.
 */
export const fieldEditsOf = (
  tables: readonly Table[],
  previousSchema: PreviousSchema,
  authoredIds: AuthoredTableIds
): readonly FieldEdit[] => {
  const tableRenames = detectTableRenames(tables, previousSchema, authoredIds)
  const previousNameOf = new Map([...tableRenames].map(([from, to]) => [to, from]))
  const columnRenamesOf = (table: Table | undefined): Renames =>
    table === undefined
      ? new Map()
      : detectFieldNameChanges(table.name, table.fields, previousSchema)
  const todayOf = (previousName: unknown): Table | undefined =>
    tables.find((table) => table.name === (tableRenames.get(String(previousName)) ?? previousName))

  return tables.flatMap((table) => {
    const previous = previousFieldsOf(previousSchema, previousNameOf.get(table.name) ?? table.name)
    if (previous === undefined) return []

    const columnRenames = columnRenamesOf(table)
    const scopeOf = (was: Field, own: Renames): RenamesInScope => {
      const linked = todayOf(linkedTableOf(was, previous))
      return { own, linked: linked === table ? own : columnRenamesOf(linked), tables: tableRenames }
    }
    const wasWritten = writtenByName(previous)
    const written = writtenByName(table.fields)
    const renamed = [
      ...[...columnRenames].filter(([from, to]) => wasWritten.get(from) === written.get(to)),
      ...computedFieldRenames(previous, table.fields, scopeOf, columnRenames),
    ]
    const accountedFor = new Set([...ENGINE_COLUMNS, ...renamed.flat()])
    /** Whether `name` is the same field on both sides, neither removed nor added. */
    const isKept = (name: string): boolean =>
      accountedFor.has(name) || wasWritten.get(name) === written.get(name)
    const removed = [...wasWritten.keys()].filter((name) => !isKept(name))
    const added = [...written.keys()].filter((name) => !isKept(name))
    return renamed.length + removed.length + added.length === 0
      ? []
      : [{ table, renamed, removed, added }]
  })
}
