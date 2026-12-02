/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What the engine checks of an outside table's columns at start, and how it
 * reads each column's value into the field declared over it.
 */

import { outsideColumnOf } from '@/domain/models/app/tables/source-service'
import { columnsStatement } from './postgres-statements'
import type { Execute } from './sql-source-transaction'
import type { SourcedTableRef } from '@/application/ports/repositories/tables/table-source'

const TEXT_TYPES = ['text', 'character varying', 'character', 'citext', 'USER-DEFINED', 'name']
const INTEGER_TYPES = ['smallint', 'integer', 'bigint', 'numeric']
const NUMBER_TYPES = [...INTEGER_TYPES, 'real', 'double precision', 'money']
const DATETIME_TYPES = ['timestamp without time zone', 'timestamp with time zone']

/** The PostgreSQL column types each field type can hold. */
const HOLDABLE: Readonly<Record<string, readonly string[]>> = {
  'single-line-text': TEXT_TYPES,
  'long-text': TEXT_TYPES,
  email: TEXT_TYPES,
  url: TEXT_TYPES,
  'phone-number': TEXT_TYPES,
  'single-select': TEXT_TYPES,
  integer: INTEGER_TYPES,
  decimal: NUMBER_TYPES,
  currency: NUMBER_TYPES,
  percentage: NUMBER_TYPES,
  checkbox: ['boolean'],
  date: ['date', ...DATETIME_TYPES],
  datetime: DATETIME_TYPES,
  json: ['json', 'jsonb'],
}

/** One column as the information schema lists it. */
export interface OutsideColumn {
  readonly name: string
  readonly dataType: string
  /** Whether the column accepts `NULL`; a column whose nullability is not read is taken to accept it. */
  readonly nullable?: boolean
}

/**
 * Why an `anonymise` erasure could not empty a column, or `undefined`: every
 * mapped column but the primary key is set to `NULL`, so each must accept it.
 */
const anonymiseRefusal = (
  table: SourcedTableRef,
  columns: readonly OutsideColumn[]
): string | undefined => {
  if (table.source.personalData?.erasure !== 'anonymise') return undefined
  const refusing = new Set(
    columns.filter((column) => column.nullable === false).map((column) => column.name)
  )
  const column = table.fields
    .map((field) => outsideColumnOf(table.source, field.name))
    .find((name) => name !== table.source.primaryKey && refusing.has(name))
  return column === undefined
    ? undefined
    : `Table '${table.name}' erases a person's rows by anonymise, which empties column '${column}', and ${table.source.table} does not allow it to be empty: declare erasure: delete, or allow the column to be empty.`
}

/**
 * Why the outside table cannot serve the table as declared, or `undefined`:
 * a field whose column is missing, or whose column's type the field cannot
 * hold, a primary key the table does not have, and an `anonymise` erasure
 * that would empty a column refusing an empty value.
 */
export const columnRefusal = (
  table: SourcedTableRef,
  columns: readonly OutsideColumn[]
): string | undefined => {
  const byName = new Map(columns.map((column) => [column.name, column.dataType]))
  const outside = table.source.table
  if (!byName.has(table.source.primaryKey)) {
    return `Table '${table.name}' reads its primary key from column '${table.source.primaryKey}', which ${outside} does not have.`
  }
  const refusals = table.fields.flatMap((field) => {
    const column = outsideColumnOf(table.source, field.name)
    const dataType = byName.get(column)
    if (dataType === undefined) {
      return [
        `Table '${table.name}' declares field '${field.name}' on column '${column}', which ${outside} does not have.`,
      ]
    }
    return (HOLDABLE[field.type] ?? []).includes(dataType)
      ? []
      : [
          `Table '${table.name}' declares field '${field.name}' on column '${column}' of type ${dataType}, which a ${field.type} field cannot hold.`,
        ]
  })
  return refusals[0] ?? anonymiseRefusal(table, columns)
}

/** The fields answered as JSON numbers. */
const NUMBER_FIELDS: ReadonlySet<string> = new Set(['currency', 'percentage'])

/**
 * An integer as the records API answers it: a number within ±(2^53 − 1), its
 * exact digits beyond, so no reader rounds it.
 */
const exactInteger = (value: unknown): unknown => {
  const digits = typeof value === 'bigint' ? value.toString() : String(value)
  if (!/^-?\d+$/.test(digits)) return value
  const big = BigInt(digits)
  const safe = BigInt(Number.MAX_SAFE_INTEGER)
  return big <= safe && big >= -safe ? Number(digits) : digits
}

/** A decimal as the exact text of its value, as on a table the app stores. */
const exactDecimal = (value: unknown): unknown =>
  typeof value === 'bigint' || typeof value === 'number' ? String(value) : value

const isoDate = (value: Date): string => value.toISOString().slice(0, 10)

/** One column's value as the field over it reads it. */
const fieldValue = (fieldType: string, value: unknown): unknown => {
  if (value === null || value === undefined) return null
  if (fieldType === 'integer') return exactInteger(value)
  if (fieldType === 'decimal') return exactDecimal(value)
  if (NUMBER_FIELDS.has(fieldType)) {
    return typeof value === 'string' || typeof value === 'bigint' ? Number(value) : value
  }
  if (value instanceof Date) return fieldType === 'date' ? isoDate(value) : value.toISOString()
  return value
}

/**
 * A row as Bun's client returned it (`values()`: the primary key first, then
 * each projected field in order) read into the record shape.
 */
export const outsideRowOf = (
  table: SourcedTableRef,
  projection: readonly string[],
  values: readonly unknown[]
): { readonly id: string; readonly fields: Readonly<Record<string, unknown>> } => {
  const typeOf = new Map(table.fields.map((field) => [field.name, field.type]))
  const [id, ...rest] = values
  return {
    id: String(id),
    fields: Object.fromEntries(
      projection.map((field, index) => [field, fieldValue(typeOf.get(field) ?? '', rest[index])])
    ),
  }
}

/** Each table's refusal, keyed by table name: a table whose columns do not hold its fields. */
export type ColumnRefusals = ReadonlyMap<string, string>

/**
 * The columns of `tables` as the information schema lists them: each table's
 * refusal, and each table's column types by column, which the permission
 * compiler judges an id against before any statement.
 */
export const checkColumns =
  (tables: readonly SourcedTableRef[]) =>
  async (
    execute: Execute
  ): Promise<{
    readonly refusals: ColumnRefusals
    readonly types: ReadonlyMap<string, ReadonlyMap<string, string>>
  }> => {
    const checked = await Promise.all(
      tables.map(async (table) => {
        const rows = await execute(columnsStatement(table))
        const columns: readonly OutsideColumn[] = rows.map(([name, dataType, nullable]) => ({
          name: String(name),
          dataType: String(dataType),
          nullable: nullable !== 'NO',
        }))
        return { table: table.name, columns, refusal: columnRefusal(table, columns) }
      })
    )
    return {
      types: new Map(
        checked.map(({ table, columns }) => [
          table,
          new Map(columns.map((column) => [column.name, column.dataType])),
        ])
      ),
      refusals: new Map(
        checked.flatMap(({ table, refusal }) =>
          refusal === undefined ? [] : [[table, refusal] as const]
        )
      ),
    }
  }
