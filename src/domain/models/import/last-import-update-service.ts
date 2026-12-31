/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What is remembered once the records of an import are in the app: for each
 * value, what the source gave and the cell the app then holds, so the next
 * import tells which of the two moved. A value the app kept as its own is
 * remembered without a cell: whatever it holds is a person's.
 *
 * What an import does not read stays remembered as it was, and of a record the
 * app no longer has, nothing but its id.
 */

import { broughtOf, plainCell, type LinkReader } from './match-cell-service'
import {
  bySourceId,
  sourceIdOf,
  type ComparedRecord,
  type ComparedTable,
} from './match-compare-service'
import type { LastImport, LastRecord, LastRecords, LastValue } from './last-import-service'
import type { Adoption, HeldRecords } from './match-adoption-service'

type Row = Readonly<Record<string, unknown>>

/** An import whose records are in the app. */
export interface LandedImport {
  readonly compared: readonly ComparedTable[]
  readonly adoptions: readonly Adoption[]
  /** What was remembered before it, under the ids of then. */
  readonly last: LastImport
  /** What the app holds now, of every table compared or remembered. */
  readonly now: Omit<HeldRecords, 'last'>
}

/** The links of an import as the app now has them: every record it brought has an id there. */
const linksIn = ({ compared, adoptions, now }: LandedImport): LinkReader => {
  const ids = new Map(
    compared.map(({ table, records }) => {
      const rows = bySourceId([...(now.binned.get(table) ?? []), ...(now.rows.get(table) ?? [])])
      const before = new Map(
        adoptions.filter((one) => one.table === table).map(({ from, to }) => [to, from] as const)
      )
      return [
        table,
        new Map(
          records.map(({ key, id }) => [
            key,
            (rows.get(id) ?? rows.get(before.get(id) ?? ''))?.['id'],
          ])
        ),
      ] as const
    })
  )
  const idOf = (table: string, key: string): string | undefined => {
    const id = ids.get(table)?.get(key)
    return id === undefined ? undefined : String(id)
  }
  return {
    idOf,
    isGone: (table, record) =>
      typeof record !== 'string' &&
      ids.get(table)?.has(record.key) === true &&
      idOf(table, record.key) === undefined,
    isAbsent: () => false,
    nameOf: () => '',
  }
}

const fieldsAfter = (
  { fields }: ComparedTable,
  record: ComparedRecord,
  {
    row,
    past,
    links,
  }: { readonly row: Row; readonly past: LastRecord | undefined; readonly links: LinkReader }
): LastRecord['fields'] => {
  const after = Object.entries(record.fields).flatMap(
    ([name, outcome]): readonly (readonly [string, LastValue])[] => {
      const field = fields.find((one) => one.name === name)
      if (field === undefined) return []
      if (outcome.kind === 'same') return outcome.was === undefined ? [] : [[name, outcome.was]]
      const brought = broughtOf(field, outcome.brought, links)
      return [[name, outcome.kind === 'kept' ? [brought] : [brought, plainCell(row[name])]]]
    }
  )
  return { ...past?.fields, ...Object.fromEntries(after) }
}

const tableAfter = (
  compared: ComparedTable | undefined,
  past: LastRecords,
  { live, links }: { readonly live: ReadonlyMap<string, Row>; readonly links: LinkReader }
): LastRecords => {
  if (compared === undefined) return past
  const landed = compared.records.flatMap((record): readonly (readonly [string, LastRecord])[] => {
    const { id, list, kind } = record
    const row = live.get(id)
    const from = list === undefined ? {} : { list }
    if (kind === 'deleted' || row === undefined) {
      return past.has(id) || kind !== 'deleted' ? [] : [[id, { ...from, fields: {} }]]
    }
    const fields = fieldsAfter(compared, record, { row, past: past.get(id), links })
    return [[id, { ...from, fields }]]
  })
  return new Map([...past, ...landed])
}

/** The ids an adoption settled in the app: one in the bin keeps the id it has there. */
const settled = (
  { adoptions, now }: LandedImport,
  table: string
): { readonly renamed: ReadonlyMap<string, string>; readonly waiting: ReadonlySet<string> } => {
  const live = bySourceId(now.rows.get(table))
  const mine = adoptions.filter((one) => one.table === table)
  return {
    renamed: new Map(
      mine.filter(({ to }) => live.has(to)).map(({ from, to }) => [from, to] as const)
    ),
    waiting: new Set(mine.filter(({ to }) => !live.has(to)).map(({ to }) => to)),
  }
}

/** What every table is remembered by, once the import is in the app. */
export const lastImportAfter = (landed: LandedImport): LastImport['records'] => {
  const { compared, last, now } = landed
  const links = linksIn(landed)
  const tables = new Set([...last.records.keys(), ...compared.map((one) => one.table)])
  return new Map(
    [...tables].map((table) => {
      const { renamed, waiting } = settled(landed, table)
      const past: LastRecords = new Map(
        [...(last.records.get(table) ?? [])].map(
          ([id, record]) => [renamed.get(id) ?? id, record] as const
        )
      )
      const live = bySourceId(now.rows.get(table))
      const one = compared.find((other) => other.table === table)
      const after = [...tableAfter(one, past, { live, links })].filter(([id]) => !waiting.has(id))
      const binned = new Set((now.binned.get(table) ?? []).map(sourceIdOf))
      return [
        table,
        new Map(
          after.map(([id, record]) =>
            live.has(id) || binned.has(id)
              ? ([id, record] as const)
              : ([id, { ...record, fields: {} }] as const)
          )
        ),
      ] as const
    })
  )
}

/** The fields each table was ever filled with, this import's included. */
export const lastFieldsAfter = (
  last: LastImport,
  compared: readonly ComparedTable[]
): LastImport['fields'] => ({
  ...last.fields,
  ...Object.fromEntries(
    compared.map(({ table, records, covers }) => [
      table,
      [
        ...new Set([
          ...(last.fields[table] ?? []),
          ...covers,
          ...records.flatMap((record) => Object.keys(record.fields)),
        ]),
      ].toSorted(),
    ])
  ),
})
