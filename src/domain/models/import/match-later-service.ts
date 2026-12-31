/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The records an import places, beside the ones the app holds: which are new,
 * which value of the others is written, and so what the app needs for them. A
 * choice, an extra field or a lifted rule is asked for by what is written
 * alone: what the source merely still holds puts back nothing a person took
 * out.
 */

import { recordTitleOf } from '@/domain/models/app/tables/record-title-service'
import { SOURCE_ID_FIELD } from './field-type-mappings'
import { listKeyOf } from './last-import-service'
import {
  absentIds,
  bySourceId,
  compareTable,
  writtenValues,
  type ArrivingTable,
  type ComparedTable,
} from './match-compare-service'
import type { HeldRecords } from './match-adoption-service'
import type { AppTable } from './match-app-service'
import type { CellField, CellReader, LinkedRecord, LinkReader } from './match-cell-service'
import type { KeepingField, NeedsChoice, TableChange } from './match-changes-service'
import type { MatchDraft } from './match-draft-service'
import type { FilledTable, NamedRecords } from './match-linked-names-service'
import type { ReceivedRecords } from './match-rules-service'
import type { PlannedSeedFile } from './seed-emission-service'
import type { MappedTable } from './table-mapper-service'

type Row = Readonly<Record<string, unknown>>

/** The records placed, table by table. */
export interface PlacedRecords {
  readonly draft: MatchDraft
  readonly tables: readonly FilledTable[]
  readonly named: readonly NamedRecords[]
  readonly keeping: readonly KeepingField[]
  /** What each table of the app gains, its fields at least. */
  readonly gaining: readonly TableChange[]
  /** The lists of their own. */
  readonly own: readonly MappedTable[]
  readonly files: readonly PlannedSeedFile[]
  /** The lists left out, as a remembered record names them: a tie to one of their records stays. */
  readonly leftOut: ReadonlySet<string>
}

const cellFieldOf = (entry: Row): CellField => ({
  name: String(entry['name']),
  type: String(entry['type']),
  entry,
})

const fieldsIn = (entry: Row): readonly CellField[] =>
  (Array.isArray(entry['fields']) ? (entry['fields'] as readonly Row[]) : []).map(cellFieldOf)

/** Every table that receives records, as the comparison reads it. */
const arrivingTables = (placed: PlacedRecords): readonly ArrivingTable[] => {
  const { draft, tables, named, keeping, gaining, own, files } = placed
  const { from } = draft.input
  return files.flatMap((file): readonly ArrivingTable[] => {
    const beside = own.find((one) => one.name === file.table)
    if (beside !== undefined) {
      const fields = fieldsIn(beside.entry)
      const { sourceId, records } = beside.source
      const list = {
        list: listKeyOf(from, sourceId),
        ids: new Set(records.map((record) => record.sourceId)),
        covers: new Set(beside.fields.map((field) => field.name)),
      }
      return [
        { table: file.table, records: file.records, fields, lists: [list], keeping: new Set() },
      ]
    }
    const target = draft.app.find((one) => one.name === file.table)
    if (target === undefined) return []
    const kept = keeping.filter((one) => one.table === target)
    const change = gaining.find((one) => one.table === file.table)
    const lists = tables
      .filter(({ fitted }) => fitted.placed.place.target === target)
      .map(({ fitted, fillings }) => {
        const { source } = fitted.placed.place
        const filled = new Set(fillings.map((one) => one.target.name))
        const gained = draft.placed.find((one) => one.place.source === source)?.gained
        return {
          list: listKeyOf(from, source.sourceId),
          ids: new Set(fitted.records.map((record) => record.id)),
          covers: new Set([
            ...filled,
            ...(gained?.values() ?? []),
            ...kept.filter((one) => filled.has(one.field.name)).map((one) => one.name),
          ]),
        }
      })
    return [
      {
        table: file.table,
        records: file.records,
        fields: [...target.fields, ...(change?.fields ?? []).map(cellFieldOf)],
        lists: [
          ...lists,
          ...named
            .filter((one) => one.table === target)
            .map(({ field, records }) => ({
              ids: new Set(records.map((record) => record.id)),
              covers: new Set([field.name]),
            })),
        ],
        keeping: new Set(kept.map((one) => one.name)),
      },
    ]
  })
}

/** Everything a link is read with, by table: its records, by key, by source id and by row id. */
const recordsOf = (
  arriving: readonly ArrivingTable[],
  held: HeldRecords,
  leftOut: ReadonlySet<string>
) => {
  const tables = new Set([...arriving.map((one) => one.table), ...held.rows.keys()])
  return new Map(
    [...tables].map((table) => {
      const one = arriving.find((other) => other.table === table)
      const live = held.rows.get(table)
      const rows = [...(held.binned.get(table) ?? []), ...(live ?? [])]
      const sourceIds = bySourceId(rows)
      const remembered = held.last.records.get(table)
      const absent = [
        ...(one === undefined ? [] : absentIds(one, held)),
        ...[...(remembered ?? [])].flatMap(([id, { list }]) =>
          list !== undefined && leftOut.has(list) ? [id] : []
        ),
      ]
      return [
        table,
        {
          isRead: live !== undefined,
          keys: new Map(
            one?.records.map(({ key, fields }) => [
              key,
              { id: String(fields[SOURCE_ID_FIELD]), fields },
            ])
          ),
          sourceIds,
          rowIds: new Map(rows.map((row) => [String(row['id']), row] as const)),
          absent: new Set(absent.map((id) => String(sourceIds.get(id)?.['id']))),
          remembered,
        },
      ] as const
    })
  )
}

/** Reads the links of the records this import places, and of the ones the app holds. */
export const linkReaderOf = (
  app: readonly AppTable[],
  arriving: readonly ArrivingTable[],
  held: HeldRecords,
  leftOut: ReadonlySet<string> = new Set()
): LinkReader => {
  const tables = recordsOf(arriving, held, leftOut)
  const titled = new Map(
    app.map((table) => [
      table.name,
      table.fields.map(({ name, type, entry }) => ({ ...entry, name, type })),
    ])
  )
  const rowOf = (table: string, key: string): Row | undefined => {
    const at = tables.get(table)
    const id = at?.keys.get(key)?.id
    return id === undefined ? undefined : at?.sourceIds.get(id)
  }
  return {
    idOf: (table, key) => {
      const row = rowOf(table, key)
      return row === undefined ? undefined : String(row['id'])
    },
    isGone: (table, record) => {
      const at = tables.get(table)
      if (at === undefined) return false
      if (typeof record === 'string') return at.isRead && !at.rowIds.has(record)
      const id = at.keys.get(record.key)?.id ?? ''
      return !at.sourceIds.has(id) && at.remembered?.has(id) === true
    },
    isAbsent: (table, id) => tables.get(table)?.absent.has(id) === true,
    nameOf: (table, record: LinkedRecord) => {
      const at = tables.get(table)
      const [id, row] =
        typeof record === 'string'
          ? [record, at?.rowIds.get(record)]
          : [record.key, rowOf(table, record.key) ?? at?.keys.get(record.key)?.fields]
      return row === undefined ? id : recordTitleOf(titled.get(table) ?? [], row)
    },
  }
}

/** The records placed, each compared with the app's. */
export const compareRecords = (
  placed: PlacedRecords,
  held: HeldRecords,
  reading: Omit<CellReader, 'links'>
): readonly ComparedTable[] => {
  const arriving = arrivingTables(placed)
  const reader = {
    ...reading,
    links: linkReaderOf(placed.draft.app, arriving, held, placed.leftOut),
  }
  return arriving.map((one) => compareTable(one, { ...held, reader }))
}

const itemsOf = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : [value])

/** Whether a record this import writes has a choice. */
export const choicesWritten = (compared: readonly ComparedTable[]): NeedsChoice => {
  const written = new Set(
    compared.flatMap(({ table, records }) =>
      records.flatMap((record) =>
        Object.entries(writtenValues(record)).flatMap(([field, value]) =>
          itemsOf(value).map((item) => JSON.stringify([table, field, item]))
        )
      )
    )
  )
  return (table, field, choice) => written.has(JSON.stringify([table, field, choice]))
}

/** The extra fields this import needs: the ones the app has, and the ones it writes a value in. */
export const keepingWritten = (
  keeping: readonly KeepingField[],
  compared: readonly ComparedTable[]
): readonly KeepingField[] =>
  keeping.filter(
    ({ table, name, held }) =>
      held ||
      compared.some(
        (one) =>
          one.table === table.name &&
          one.records.some((record) => record.fields[name]?.kind === 'written')
      )
  )

/** The records the rules of the app are judged on: what it will hold, not what the source does. */
export const receivedOf = (
  tables: readonly AppTable[],
  compared: readonly ComparedTable[]
): readonly ReceivedRecords[] =>
  tables.map((table) => ({
    table,
    records: (compared.find((one) => one.table === table.name)?.records ?? [])
      .filter((record) => record.kind !== 'deleted')
      .map((record) => ({
        id: record.id,
        values: writtenValues(record),
        ...(record.kind === 'held' ? { held: true } : {}),
      })),
  }))

/**
 * The seed files without what the app was not given: a value whose choice, or
 * whose extra field, a person took out, and no record written needs.
 */
export const withinApp = (
  files: readonly PlannedSeedFile[],
  {
    keeping,
    used,
    options,
    changes,
  }: {
    readonly keeping: readonly KeepingField[]
    readonly used: readonly KeepingField[]
    /** What every value of the source would have added. */
    readonly options: readonly TableChange[]
    readonly changes: readonly TableChange[]
  }
): readonly PlannedSeedFile[] => {
  const choicesIn = (tables: readonly TableChange[]) =>
    tables.flatMap(({ table, options: added }) =>
      added.flatMap((one) =>
        one.options.map((option) => JSON.stringify([table, one.field, option]))
      )
    )
  const kept = new Set(choicesIn(changes))
  const missing = new Set(
    options.flatMap(({ table, options: added }) =>
      added.flatMap(({ field, options: all }) =>
        all
          .filter((option) => !kept.has(JSON.stringify([table, field, option])))
          .map((option) =>
            JSON.stringify([
              table,
              field,
              typeof option === 'object' && option !== null ? (option as Row)['value'] : option,
            ])
          )
      )
    )
  )
  const gone = new Set(
    keeping.filter((one) => !used.includes(one)).map((one) => `${one.table.name}\u0000${one.name}`)
  )
  if (missing.size + gone.size === 0) return files
  return files.map((file) => ({
    ...file,
    records: file.records.map(({ key, fields }) => ({
      key,
      fields: Object.fromEntries(
        Object.entries(fields).flatMap(([name, value]) => {
          if (gone.has(`${file.table}\u0000${name}`)) return []
          const offered = itemsOf(value).filter(
            (item) => !missing.has(JSON.stringify([file.table, name, item]))
          )
          if (offered.length === itemsOf(value).length) return [[name, value] as const]
          return offered.length === 0 ? [] : [[name, offered] as const]
        })
      ),
    })),
  }))
}
