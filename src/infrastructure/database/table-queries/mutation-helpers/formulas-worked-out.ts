/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A table's formulas worked out by the database on rows that are not stored
 * yet: the values a business rule reads of a record as a write leaves it. The
 * SQL of a formula is the one its column, its trigger or its view is written
 * with (`formula/`), so a rule never judges another value than the one stored.
 *
 * The rows travel as one JSON parameter, read back typed as the table types
 * its columns, and every formula of every row is one statement. The table is
 * named for its row type alone: no record is read, so the caller's organisation
 * limits nothing here.
 */

import { sql, type SQL } from 'drizzle-orm'
import { normalizeDateValues } from '@/domain/models/app/tables/empty-date-service'
import { formulasComputedAtRead } from '@/domain/models/app/tables/formula-clock-notice-service'
import { formulaInputsOf } from '@/domain/models/app/tables/formula-read-set-service'
import { INTRINSIC_TABLE_COLUMNS } from '@/domain/models/app/tables/system-fields'
import { pinFormulaClock } from '@/infrastructure/database/formula/formula-dev-clock'
import { formulasReadInUtc } from '@/infrastructure/database/formula/formula-session-zone'
import { translateFormula } from '@/infrastructure/database/formula/formula-translation'
import { castFormulaDivisionOperands } from '@/infrastructure/database/formula/formula-utils'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import { shouldCreateDatabaseColumn } from '@/infrastructure/database/sql/sql-field-predicates'
import {
  formulaColumnTypeOf,
  mapFieldTypeToDialect,
} from '@/infrastructure/database/sql/sql-type-mappings'
import { tableIdentifier } from '../statement/validation'
import type { TenantDialect } from '../statement/tenant-relation'
import type { WorkedFormulas } from '@/application/ports/repositories/tables/in-transaction-rule-judge'
import type { FormulaAsk } from '@/domain/models/app/tables/rule-formulas-service'

type Field = FormulaAsk['table']['fields'][number]
type FormulaField = Field & { readonly type: 'formula'; readonly formula: string }

/** Where the statements run: a transaction, or the client when none is taken. */
interface WorkingOn {
  readonly tx: Parameters<typeof executeRawOn>[1]
  readonly dialect: TenantDialect
}

/** The column carrying each row's position, which no field may be named. */
const POSITION = sql.identifier('$position')

const isFormulaField = (field: Field): field is FormulaField =>
  field.type === 'formula' && 'formula' in field && typeof field.formula === 'string'

/** The formulas to compute, those a formula asked for reads included, each after the ones it reads. */
const formulasInOrder = ({ table, formulas }: FormulaAsk): readonly FormulaField[] => {
  const needed = new Set(formulas.flatMap((name) => [name, ...formulaInputsOf(table, name)]))
  return table.fields
    .filter((field): field is FormulaField => isFormulaField(field) && needed.has(field.name))
    .toSorted((a, b) => formulaInputsOf(table, a.name).size - formulaInputsOf(table, b.name).size)
}

/** Whether a field has a value a formula can read: a column of the table, or of its view. */
const hasValue = (field: Field): boolean =>
  field.type === 'count' || shouldCreateDatabaseColumn(field)

const COMPUTED_AT_READ: ReadonlySet<string> = new Set(['count', 'rollup', 'lookup'])

/** The columns `ordered` read, by name, with the type SQLite stores a declared field in. */
const inputsOf = ({ table }: FormulaAsk, ordered: readonly FormulaField[]) => {
  const read = new Set(ordered.flatMap((field) => [...formulaInputsOf(table, field.name)]))
  const declared = table.fields
    .filter((field) => field.type !== 'formula' && read.has(field.name) && hasValue(field))
    .map((field) => ({
      name: field.name,
      storedAs: COMPUTED_AT_READ.has(field.type)
        ? undefined
        : mapFieldTypeToDialect(field, 'sqlite'),
    }))
  const intrinsic = INTRINSIC_TABLE_COLUMNS.filter(
    (name) =>
      !table.fields.some((field) => field.name === name) &&
      ordered.some((field) => new RegExp(`\\b${name}\\b`, 'i').test(field.formula))
  ).map((name) => ({ name, storedAs: undefined }))
  return [...declared, ...intrinsic]
}

type Input = ReturnType<typeof inputsOf>[number]

/** The value of `name` in a JSON row, stored as SQLite's column of that type stores it. */
const sqliteInput = ({ name, storedAs }: Input): Readonly<SQL> => {
  const value = sql`json_extract(r.value, ${`$."${name}"`})`
  if (storedAs === undefined) return value
  if (storedAs === 'TEXT') return sql`CAST(${value} AS TEXT)`
  return storedAs === 'REAL' ? sql`CAST(${value} AS REAL)` : sql`CAST(${value} AS NUMERIC)`
}

/** The rows as a relation: their position, and each input typed as the table types it. */
const typedRows = (
  dialect: TenantDialect,
  tableName: string,
  inputs: readonly Input[],
  json: string
): Readonly<SQL> => {
  const columns = (read: (input: Input) => Readonly<SQL>) =>
    inputs.map((input) => sql`, ${read(input)} AS ${sql.identifier(input.name)}`)
  return dialect.sql.byEngine({
    postgres: () => sql`SELECT r.position AS ${POSITION}${sql.join(
      columns(({ name }) => sql`p.${sql.identifier(name)}`)
    )} FROM jsonb_array_elements(${dialect.sql.bindJsonText(json)}) WITH ORDINALITY AS r(value, position),
      LATERAL jsonb_populate_record(NULL::${tableIdentifier(tableName)}, r.value) AS p`,
    sqlite: () =>
      sql`SELECT r.key AS ${POSITION}${sql.join(columns(sqliteInput))} FROM json_each(${json}) AS r`,
  })()
}

/** A formula's value, in the type its column stores it in; one computed by the view has no column. */
const formulaValue = (
  dialect: TenantDialect,
  field: FormulaField,
  fields: readonly Field[],
  inView: boolean
): Readonly<SQL> => {
  const { kind } = dialect
  const translated = translateFormula(kind, field.formula, fields)
  const text = pinFormulaClock(castFormulaDivisionOperands(kind, translated, fields), kind)
  // sql-literal: identifier -- the formula of the app's own config, checked at load and written the same way in the table's DDL.
  const value = sql`(${sql.raw(text)})`
  if (inView) return value
  const type = formulaColumnTypeOf(field, kind)
  // A SQLite column only turns a value into its type when nothing is lost; text always is.
  const typed = dialect.sql.byEngine({ postgres: true, sqlite: type === 'TEXT' })
  // sql-literal: keyword -- a column type of the closed map of formula result types.
  return typed ? sql`CAST(${value} AS ${sql.raw(type)})` : value
}

/** The statement: the typed rows, then one step per formula, each reading the steps before it. */
const statementOf = (
  dialect: TenantDialect,
  ask: FormulaAsk,
  ordered: readonly FormulaField[]
): Readonly<SQL> => {
  const { fields, name: tableName } = ask.table
  const inputs = inputsOf(ask, ordered)
  const inView = formulasComputedAtRead(fields)
  const json = JSON.stringify(ask.rows.map((row) => inputValues(row, inputs, fields)))
  const steps = ordered.reduce<Readonly<SQL>>(
    (previous, field) =>
      sql`SELECT step.*, ${formulaValue(dialect, field, fields, inView.has(field.name))} AS ${sql.identifier(field.name)} FROM (${previous}) AS step`,
    typedRows(dialect, tableName, inputs, json)
  )
  const asked = sql.join(
    ask.formulas.map((name) => sql.identifier(name)),
    sql.raw(', ')
  )
  return sql`SELECT ${asked} FROM (${steps}) AS worked ORDER BY ${POSITION}`
}

/** The values of `row` the formulas read, its dates as a write stores them. */
const inputValues = (
  row: Readonly<Record<string, unknown>>,
  inputs: readonly Input[],
  fields: readonly Field[]
): Readonly<Record<string, unknown>> =>
  normalizeDateValues(
    Object.fromEntries(
      inputs.flatMap(({ name }) => (row[name] === undefined ? [] : [[name, row[name]] as const]))
    ),
    fields
  )

/** `run` with the transaction's session reading dates as the formula triggers do, then as it was. */
const inUtcSession = async <A>({ tx, dialect }: WorkingOn, run: () => Promise<A>): Promise<A> => {
  const setting = (zone: string, style: string) =>
    executeRawOn(
      dialect.kind,
      tx,
      sql`SELECT set_config('TimeZone', ${zone}, true), set_config('DateStyle', ${style}, true)`
    )
  const [was] = await executeRawOn(
    dialect.kind,
    tx,
    sql`SELECT current_setting('TimeZone') AS zone, current_setting('DateStyle') AS style`
  )
  await setting('UTC', 'ISO, YMD')
  const answer = await run()
  await setting(String(was?.['zone']), String(was?.['style']))
  return answer
}

/**
 * Whether working `ask` out changes the session's settings on the way, which
 * takes a transaction of its own where none is open.
 */
export const takesTransaction = (dialect: TenantDialect, ask: FormulaAsk): boolean =>
  dialect.sql.byEngine({
    postgres: () => formulasReadInUtc(formulasInOrder(ask), ask.table.fields),
    sqlite: () => false,
  })()

/** The formulas `ask` names, worked out on each of its rows, in their order. */
export const workOutFormulas = async (on: WorkingOn, ask: FormulaAsk): Promise<WorkedFormulas> => {
  if (ask.rows.length === 0) return []
  const statement = statementOf(on.dialect, ask, formulasInOrder(ask))
  const run = () => executeRawOn(on.dialect.kind, on.tx, statement)
  return takesTransaction(on.dialect, ask) ? inUtcSession(on, run) : run()
}
