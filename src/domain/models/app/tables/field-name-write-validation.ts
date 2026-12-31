/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The NAMES a write carries, judged before any of its values, for one writer.
 *
 * A write naming a field the table does not declare must tell a caller nothing
 * the table definition does not already show her:
 *
 *  - a caller who may read or write EVERY declared field of the table
 *    ({@link knowsEveryField}) already sees every name, so she is told which
 *    name of her write the table does not declare ({@link undeclaredWriteName});
 *  - anyone else, on a table holding a field she may neither read nor write, is
 *    answered for an undeclared name exactly as for a field she may not write,
 *    and so is a computed field she may not read ({@link hiddenWriteNames}):
 *    the door that refuses or strips such a field refuses or strips these.
 *
 * Every write door asks both: its own field-permission step reads
 * {@link hiddenWriteNames}, and its name rule {@link undeclaredWriteName}.
 */

import {
  belongsToOrganizations,
  ORGANIZATION_COLUMN,
  ORGANIZATION_RECORD_KEY,
} from '../auth/organizations-service'
import { ENGINE_DATE_TYPE_BY_NAME } from './engine-date-name-service'
import { isFieldReadableByCaller } from './field-read-filter-service'
import { forbiddenWriteFields, type FieldWriter } from './field-write-permission-service'
import { isReadonlyComputedFieldType } from './fields/field'
import { AUTHORSHIP_TABLE_COLUMNS, INTRINSIC_TABLE_COLUMNS } from './system-fields'
import type { App } from '@/domain/models/app'

/** Column names the engine keeps on its own, which a write may name without declaring them. */
export const ENGINE_WRITE_COLUMNS: ReadonlySet<string> = new Set<string>([
  ...INTRINSIC_TABLE_COLUMNS,
  ...AUTHORSHIP_TABLE_COLUMNS,
])

/** Whether a write creates records or changes them. */
export type EngineWrite = 'create' | 'update'

/**
 * The engine-kept names refused whether or not the table declares a field so
 * named: `id` on every write, and the two timestamps the engine stamps on an
 * update.
 */
const ALWAYS_REFUSED_ENGINE_NAMES: Readonly<Record<EngineWrite, ReadonlySet<string>>> = {
  create: new Set(['id']),
  update: new Set(['id', 'created_at', 'updated_at']),
}

/**
 * The field types whose value is a date the engine stamps: the creation time,
 * the time of each change and the trash date. A write naming a field of one of
 * these types is refused whatever the field is called; the trash has its own
 * doors (the delete and restore routes), and creation dates come from the seed.
 */
export const ENGINE_STAMPED_DATE_FIELD_TYPES: ReadonlySet<string> = new Set([
  'created-at',
  'updated-at',
  'deleted-at',
])

/**
 * The two names a customer table's record says its organisation by. The engine
 * files each record in its writer's and never moves it, so no write names one;
 * a customer table may not declare a field under either.
 */
const ORGANIZATION_WRITE_NAMES: ReadonlySet<string> = new Set([
  ORGANIZATION_RECORD_KEY,
  ORGANIZATION_COLUMN,
])

const tableOf = (app: App, tableName: string) =>
  app.tables?.find((table) => table.name === tableName)

/** May the writer write this one field? The rule every write door asks. */
const writes = (app: App, tableName: string, writer: FieldWriter, name: string): boolean =>
  forbiddenWriteFields(app, tableName, writer, { [name]: true }).length === 0

/**
 * Whether the writer may read or write this field: a field she may do neither
 * with is not part of the table she sees.
 */
export const mayUseField = (
  app: App,
  tableName: string,
  writer: FieldWriter,
  name: string
): boolean =>
  isFieldReadableByCaller(app, tableName, writer, name) || writes(app, tableName, writer, name)

/**
 * Who a write is judged for by {@link engineKeptWriteName}: a caller of the
 * records API, an MCP client or a hand-started run (her role and groups), or
 * the system, which writes as no one and may use every field.
 */
export type EngineNameWriter = FieldWriter | 'system'

/** Where a write lands and who makes it, as {@link engineKeptWriteName} reads them. */
export interface EngineNameScope {
  readonly app: App
  readonly tableName: string
  readonly writer: EngineNameWriter
}

/** Whether any of `payloads` names one of {@link ENGINE_WRITE_COLUMNS}, in any letter case. */
export const namesEngineColumn = (
  payloads: ReadonlyArray<Readonly<Record<string, unknown>>>
): boolean =>
  payloads.some((payload) =>
    Object.keys(payload).some((name) => ENGINE_WRITE_COLUMNS.has(name.toLowerCase()))
  )

/**
 * The first name, in payload order, that a client write may not set because
 * the engine keeps it: one of {@link ENGINE_WRITE_COLUMNS} the table declares
 * no field of that the writer may read or write, or a name refused on this
 * kind of write whatever the table declares. Every write road asks it first,
 * for the whole payload (every record of a batch), before any field
 * permission.
 *
 * A field the table declares under one of these names keeps its own rules for
 * a writer who may read or write it under its own rule ({@link mayUseField}). For anyone else it
 * is not part of the table she sees, so its name is answered exactly as on a
 * table declaring no such field: the answer never tells her it is there.
 *
 * A declared field of a type in {@link ENGINE_STAMPED_DATE_FIELD_TYPES} is
 * refused whatever its name, and a declared field named after one of those
 * dates (`updated_at` declared as a `datetime`) whatever its type, for every
 * writer who may use it, the system included. One she may not use is left to the field-permission rule, so the
 * refusal never names a field she could not otherwise see.
 *
 * A name is matched in any letter case (`DELETED_AT`, `Created_At`): SQLite
 * resolves a quoted column name without regard to case, so such a key would
 * reach the engine's own column there. A declared field name is lowercase, so
 * a name in another case is never a declared field.
 */
export const engineKeptWriteName = (
  { app, tableName, writer }: EngineNameScope,
  payloads: ReadonlyArray<Readonly<Record<string, unknown>>>,
  write: EngineWrite
): string | undefined => {
  const usable = (tableOf(app, tableName)?.fields ?? []).filter(
    (field) => writer === 'system' || mayUseField(app, tableName, writer, field.name)
  )
  const declared = new Set(usable.map((field) => field.name))
  const stampedDates = new Set(
    usable
      .filter(
        (field) =>
          ENGINE_STAMPED_DATE_FIELD_TYPES.has(field.type) ||
          ENGINE_DATE_TYPE_BY_NAME.has(field.name)
      )
      .map((field) => field.name)
  )
  const always = ALWAYS_REFUSED_ENGINE_NAMES[write]
  const ofOrganizations = belongsToOrganizations(app, tableName)
  return payloads
    .flatMap((payload) => Object.keys(payload))
    .find((name) => {
      const folded = name.toLowerCase()
      return (
        always.has(folded) ||
        (ofOrganizations && ORGANIZATION_WRITE_NAMES.has(folded)) ||
        stampedDates.has(name) ||
        (ENGINE_WRITE_COLUMNS.has(folded) && !declared.has(name))
      )
    })
}

/**
 * Whether every declared field of the table, computed ones included, is one
 * the writer may read or write: the table definition then shows her every
 * name, and naming the one she mistyped gives nothing away.
 */
export const knowsEveryField = (app: App, tableName: string, writer: FieldWriter): boolean =>
  (tableOf(app, tableName)?.fields ?? []).every((field) =>
    mayUseField(app, tableName, writer, field.name)
  )

/**
 * The names of `fields` answered to the writer as a field she may not write,
 * in the payload's order: each declared field she may not write
 * (`forbiddenWriteFields`), each computed field she may not read, and — on a
 * table holding a field she may neither read nor write — each name the table
 * does not declare. Empty when the table is not declared.
 */
export const hiddenWriteNames = (
  app: App,
  tableName: string,
  writer: FieldWriter,
  fields: Readonly<Record<string, unknown>>
): readonly string[] => {
  const table = tableOf(app, tableName)
  if (table === undefined) return []
  const forbidden = new Set(forbiddenWriteFields(app, tableName, writer, fields))
  const declared = new Map(table.fields.map((field) => [field.name, field.type] as const))
  const names = Object.keys(fields)
  const undeclaredHidden =
    names.some((name) => !declared.has(name) && !ENGINE_WRITE_COLUMNS.has(name)) &&
    !knowsEveryField(app, tableName, writer)
  return names.filter((name) => {
    if (forbidden.has(name)) return true
    if (ENGINE_WRITE_COLUMNS.has(name)) return false
    const type = declared.get(name)
    if (type === undefined) return undeclaredHidden
    return (
      isReadonlyComputedFieldType(type) && !isFieldReadableByCaller(app, tableName, writer, name)
    )
  })
}

/**
 * The first name of `fields` the table does not declare, for a writer who may
 * read or write every field of it ({@link knowsEveryField}); `undefined` for
 * anyone else, whose undeclared names are {@link hiddenWriteNames}', and when
 * every name is declared.
 */
export const undeclaredWriteName = (
  app: App,
  tableName: string,
  writer: FieldWriter,
  fields: Readonly<Record<string, unknown>>
): string | undefined => {
  const table = tableOf(app, tableName)
  if (table === undefined) return undefined
  const declared = new Set(table.fields.map((field) => field.name))
  const unknown = Object.keys(fields).find(
    (name) => !declared.has(name) && !ENGINE_WRITE_COLUMNS.has(name)
  )
  return unknown !== undefined && knowsEveryField(app, tableName, writer) ? unknown : undefined
}
