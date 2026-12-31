/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What an import writes in an app that holds its records already. Three values
 * are compared for each field: what the last import brought, what the source
 * gives now, and what the app holds.
 *
 * What did not change in the source is not written, whatever became of it in
 * the app. What changed in the source alone is written. What changed on both
 * sides stays as the app has it, and is reported once. A record deleted in the
 * app is not brought back, and one the source no longer has stays.
 *
 * With nothing remembered of a record, nothing says which side changed: every
 * value the app holds stays, an empty one too, and each difference is reported.
 */

import { recordTitleOf } from '@/domain/models/app/tables/record-title-service'
import { SOURCE_ID_FIELD } from './field-type-mappings'
import {
  cellText,
  emptiedValue,
  holdsValue,
  isEmptyCell,
  sameBrought,
  sameCell,
  withAbsentTies,
  writableValue,
  type CellField,
  type CellReader,
} from './match-cell-service'
import type { LastImport, LastRecord, LastValue } from './last-import-service'
import type { SeedRecordOut } from './seed-emission-service'

type Row = Readonly<Record<string, unknown>>
type Rows = ReadonlyMap<string, readonly Row[]>

/** One source list among those a table receives; no name for the records added by their name alone. */
export interface ArrivingList {
  /** The list, as a remembered record names it. */
  readonly list?: string
  /** The ids of its records, as the table keeps them. */
  readonly ids: ReadonlySet<string>
  /** The fields it fills: one it leaves empty was emptied there, any other is not its matter. */
  readonly covers: ReadonlySet<string>
}

/** One table that receives records. */
export interface ArrivingTable {
  readonly table: string
  readonly records: readonly SeedRecordOut[]
  readonly fields: readonly CellField[]
  readonly lists: readonly ArrivingList[]
  /** The extra fields that keep a value as written: one taken out returns only for a new value. */
  readonly keeping: ReadonlySet<string>
}

/** What the app holds, and what is remembered of the last import. */
export interface CompareWith {
  /** The rows of each table, with their `id` and `source_id`. */
  readonly rows: Rows
  /** The same of the ones in the bin. */
  readonly binned: Rows
  readonly last: LastImport
  readonly reader: CellReader
}

/** What becomes of one field of one record. */
export type FieldOutcome =
  /** The source gives what it gave: as remembered. */
  | { readonly kind: 'same'; readonly was: LastValue | undefined }
  /** The app holds what the source gives. */
  | { readonly kind: 'held'; readonly brought: unknown }
  | { readonly kind: 'written'; readonly brought: unknown; readonly value: unknown }
  /** The app keeps its own; `told` when the report says so. */
  | { readonly kind: 'kept'; readonly brought: unknown; readonly told: boolean }

/** One record that arrives, beside the app's. */
export interface ComparedRecord {
  readonly id: string
  readonly key: string
  readonly list?: string
  /** Not in the app yet, there, or deleted there. */
  readonly kind: 'new' | 'held' | 'deleted'
  /** Its database id, when it is there. */
  readonly row?: string | number
  readonly createdAt?: unknown
  readonly fields: Readonly<Record<string, FieldOutcome>>
}

/** A value the app keeps where the source has another. */
export interface KeptChange {
  readonly table: string
  readonly record: string
  readonly field: string
  readonly kept: string
  readonly source: string
  /** Something remembered says both sides changed it; else nothing says which did. */
  readonly both: boolean
}

/** One table compared. */
export interface ComparedTable {
  readonly table: string
  readonly fields: readonly CellField[]
  /** The fields its lists fill, whatever their records hold. */
  readonly covers: readonly string[]
  readonly records: readonly ComparedRecord[]
  readonly keptChanges: readonly KeptChange[]
  /** The records its lists had last time and no longer have, still in the app. */
  readonly gone: number
}

/** The columns an import writes once, when it creates the record. */
const INSERT_ONLY_TYPES: ReadonlySet<string> = new Set(['autonumber', 'created-at'])

const isCompared = ({ name, type }: CellField): boolean =>
  name !== SOURCE_ID_FIELD && name !== 'created_at' && !INSERT_ONLY_TYPES.has(type)

/** The id a row's source gives it; empty for one no import brought. */
export const sourceIdOf = (row: Row): string => String(row[SOURCE_ID_FIELD] ?? '')

/** The rows of one table by the id their source gives them. */
export const bySourceId = (rows: readonly Row[] | undefined): ReadonlyMap<string, Row> =>
  new Map((rows ?? []).flatMap((row) => (sourceIdOf(row) === '' ? [] : [[sourceIdOf(row), row]])))

interface FieldInput {
  readonly table: string
  readonly field: CellField
  readonly key: string
  readonly given: unknown
  readonly row: Row
  readonly past: LastRecord | undefined
  readonly keeping: ReadonlySet<string>
  readonly reader: CellReader
}

/** Whether nobody has touched a cell since the import that left it. */
const isUntouched = (field: CellField, was: LastValue | undefined, cell: unknown): boolean => {
  // Never brought, or brought empty and left as it was: an empty cell is still nobody's.
  if (was === undefined || (was.length === 1 && was[0] === null)) return isEmptyCell(field, cell)
  return was.length > 1 && sameCell(was[1], cell)
}

/** A field the app has, whose value the source changed. */
const changedOutcome = (
  { table, field, key, row, past, reader }: FieldInput,
  brought: unknown,
  written: FieldOutcome
): FieldOutcome => {
  const cell = row[field.name]
  if (holdsValue(field, cell, { table, key, value: brought }, reader))
    return { kind: 'held', brought }
  if (past === undefined) {
    return { kind: 'kept', brought, told: !sameBrought(field, undefined, brought, reader.links) }
  }
  return isUntouched(field, past.fields[field.name], cell)
    ? written
    : { kind: 'kept', brought, told: true }
}

/** One field of a record the app holds. */
const fieldOutcome = (input: FieldInput): FieldOutcome => {
  const { field, row, past, keeping, reader } = input
  const { links } = reader
  const was = past?.fields[field.name]
  const before = was?.[0]
  const brought = withAbsentTies(field, { before, now: input.given }, links)
  const isEmpty = sameBrought(field, undefined, brought, links)
  const isSame = past !== undefined && sameBrought(field, before, brought, links)
  const written: FieldOutcome = {
    kind: 'written',
    brought,
    value: isEmpty ? emptiedValue(field) : writableValue(field, brought, links),
  }
  if (!Object.hasOwn(row, field.name)) {
    // The app gains the field with this import: every value it has goes in, and
    // of an extra field a person took out, the new ones alone.
    return isEmpty || (isSame && keeping.has(field.name)) ? { kind: 'same', was } : written
  }
  return isSame ? { kind: 'same', was } : changedOutcome(input, brought, written)
}

/** A record the app does not have yet: every value it gives, without the links to records gone for good. */
const newFields = (
  fields: readonly CellField[],
  given: Row,
  { links }: CellReader
): ComparedRecord['fields'] =>
  Object.fromEntries(
    fields.flatMap((field): readonly (readonly [string, FieldOutcome])[] => {
      const brought = given[field.name]
      const value = brought === undefined ? undefined : writableValue(field, brought, links)
      return field.name === SOURCE_ID_FIELD || value === undefined || value === null
        ? []
        : [[field.name, { kind: 'written', brought, value }] as const]
    })
  )

/** The records of one table its lists had last time and no longer have, still in the app. */
export const absentIds = (
  { table, lists }: Pick<ArrivingTable, 'table' | 'lists'>,
  { rows, last }: Pick<CompareWith, 'rows' | 'last'>
): readonly string[] => {
  const live = bySourceId(rows.get(table))
  const read = new Set(lists.flatMap(({ list }) => list ?? []))
  const arriving = new Set(lists.flatMap(({ ids }) => [...ids]))
  return [...(last.records.get(table) ?? [])].flatMap(([id, { list }]) =>
    list !== undefined && read.has(list) && !arriving.has(id) && live.has(id) ? [id] : []
  )
}

type At = Pick<ComparedRecord, 'id' | 'key' | 'list'>

/** One record the app does not hold now: new, or deleted there. */
const absentRecord = (
  at: At,
  given: Row,
  isDeleted: boolean,
  { fields, reader }: { readonly fields: readonly CellField[]; readonly reader: CellReader }
): ComparedRecord => ({
  ...at,
  kind: isDeleted ? 'deleted' : 'new',
  ...(given['created_at'] === undefined ? {} : { createdAt: given['created_at'] }),
  fields: isDeleted ? {} : newFields(fields, given, reader),
})

/** One record the app holds, field by field, and the values it keeps against the source's. */
const heldRecord = (
  at: At,
  given: Row,
  held: Omit<FieldInput, 'field' | 'key' | 'given'> & {
    readonly fields: readonly CellField[]
    readonly covers: ReadonlySet<string> | undefined
  }
): { readonly record: ComparedRecord; readonly kept: readonly KeptChange[] } => {
  const { fields, covers, ...reading } = held
  const { table, row, past, reader } = reading
  const outcomes = fields
    .filter(isCompared)
    .filter(({ name }) => covers?.has(name) === true || Object.hasOwn(given, name))
    .map((field) => ({
      field,
      is: fieldOutcome({ ...reading, field, key: at.key, given: given[field.name] }),
    }))
  const titled = fields.map(({ name, type, entry }) => ({ ...entry, name, type }))
  return {
    record: {
      ...at,
      kind: 'held',
      row: row['id'] as string | number,
      fields: Object.fromEntries(outcomes.map(({ field, is }) => [field.name, is] as const)),
    },
    kept: outcomes.flatMap(({ field, is }) =>
      is.kind === 'kept' && is.told
        ? [
            {
              table,
              record: recordTitleOf(titled, row),
              field: field.name,
              kept: cellText(field, row[field.name], reader),
              source: cellText(field, is.brought, reader),
              both: past !== undefined,
            },
          ]
        : []
    ),
  }
}

/** Compare one table's records with the ones the app holds. */
export const compareTable = (arriving: ArrivingTable, held: CompareWith): ComparedTable => {
  const { table, fields, lists, keeping } = arriving
  const { reader } = held
  const live = bySourceId(held.rows.get(table))
  const binned = bySourceId(held.binned.get(table))
  const remembered = held.last.records.get(table)
  const listOf = new Map(lists.flatMap((list) => [...list.ids].map((id) => [id, list] as const)))
  const both = arriving.records.map(({ key, fields: given }) => {
    const id = String(given[SOURCE_ID_FIELD] ?? key)
    const from = listOf.get(id)
    const at = { id, key, ...(from?.list === undefined ? {} : { list: from.list }) }
    const row = live.get(id)
    const past = remembered?.get(id)
    if (row !== undefined) {
      const reading = { table, row, past, keeping, reader }
      return heldRecord(at, given, { ...reading, fields, covers: from?.covers })
    }
    const isDeleted = binned.has(id) || past !== undefined
    return { record: absentRecord(at, given, isDeleted, { fields, reader }), kept: [] }
  })
  return {
    table,
    fields,
    covers: [...new Set(lists.flatMap((list) => [...list.covers]))],
    records: both.map(({ record }) => record),
    keptChanges: both.flatMap(({ kept }) => kept),
    gone: absentIds(arriving, held).length,
  }
}

/** The values a record is given: a new one whole, one the app has only what changes. */
export const writtenValues = ({ fields }: ComparedRecord): Row =>
  Object.fromEntries(
    Object.entries(fields).flatMap(([name, outcome]) =>
      outcome.kind === 'written' ? [[name, outcome.value] as const] : []
    )
  )
