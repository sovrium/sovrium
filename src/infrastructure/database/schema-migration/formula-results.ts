/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Whether the column of a formula holds only what the formula works out, asked
 * when a stored field takes the formula's place, under its name or another.
 *
 * Its results are another field's, so the new field starts empty, and the
 * formula put back works them out again: nothing is lost and nothing is asked.
 * The database is what tells, never the config alone. A column the database
 * generates holds nothing else. One that triggers fill does when no record, a
 * deleted one included, holds a value different from what the RECORDED formula,
 * the one last applied, works out for it now. When that cannot be worked out,
 * the column counts as typed and the start asks, as for a removal.
 *
 * In a column made anew by hand, a text and the result may count as the same
 * value and be two: under a collation that ignores case, or as numbers. On
 * PostgreSQL a column that has not the type and the collation the engine gives
 * the column of that formula therefore counts as typed, whatever it holds.
 *
 * Only the column of a formula the table itself stores: one found under a
 * lookup, a rollup or a count holds what was typed before the field was worked
 * out.
 *
 * Read before anything is altered, on the relation that holds the rows, and
 * only for an edit that puts a stored field in a formula's place.
 */

import { Effect } from 'effect'
import { quoteSqlIdentifier } from '@/domain/kernel/sql/sql-formatting'
import { formulaValueOf } from '../formula/formula-trigger-generators'
import { executeSQL, type SQLExecutionError, type TransactionLike } from '../sql/sql-execution'
import { isPhysicalColumnField } from '../sql/sql-field-predicates'
import { formulaColumnTypeOf } from '../sql/sql-type-mappings'
import { planColumnChanges, recordedFieldsOf, type ColumnChangeInputs } from './column-change-plan'
import { newStartNotice } from './column-change-refusals'
import { holdsNoValue, isGeneratedColumn } from './empty-column-drops'
import { isFilledByItsColumn, takesValuesOfItsColumn } from './view-field-replacements'
import type { Fields } from '@/domain/models/app/tables/fields'

type Field = Fields[number]
type FormulaField = Field & {
  readonly type: 'formula'
  readonly formula: string
  readonly resultType?: string
}

/** What an edit that puts stored fields in the place of formulas does to their columns. */
export interface FormulaResults {
  /** The columns that hold only what their formula works out. */
  readonly workedOut: ReadonlySet<string>
  /** One line per stored field that starts anew where records hold results. */
  readonly notices: readonly string[]
}

const NO_FORMULA_REPLACED: FormulaResults = { workedOut: new Set(), notices: [] }

/** One formula a stored field takes the place of. */
interface ReplacedFormula {
  readonly formula: FormulaField
  /** The name of the stored field. */
  readonly by: string
}

type Params = Omit<ColumnChangeInputs, 'physicalTableName'> & {
  readonly tx: TransactionLike
  /** The relation holding the rows today. */
  readonly source: string
}

const isStoredFormula = (field: Field, fields: readonly Field[]): field is FormulaField =>
  field.type === 'formula' &&
  'formula' in field &&
  typeof field.formula === 'string' &&
  isPhysicalColumnField(field, fields)

const replacedFormulas = (
  params: Params,
  recorded: readonly Field[]
): readonly ReplacedFormula[] => {
  const { leaving } = planColumnChanges({ ...params, physicalTableName: params.source })
  return [...leaving].flatMap(([column, reason]) => {
    if (reason.kind !== 'replaced' || reason.nowWorkedOut) return []
    const formula = recorded.find((field) => field.name === column)
    return formula !== undefined && isStoredFormula(formula, recorded)
      ? [{ formula, by: reason.by }]
      : []
  })
}

/**
 * The type PostgreSQL stores `column` in when it is the column the engine makes
 * for the formula: of the type `made`, with no length nor precision of its own,
 * and of that type's own collation. Or TEXT, which a version before 0.30 gave
 * the columns of every formula at the first edit of their table.
 */
const engineColumnSql = (
  made: string
): string => `SELECT format_type(a.atttypid, NULL) AS type, a.attcollation <> 0 AS collated
  FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid JOIN pg_type y ON y.oid = a.atttypid
 WHERE c.relname = $1 AND pg_table_is_visible(c.oid) AND a.attname = $2 AND NOT a.attisdropped
   AND a.atttypid IN ('${made}'::regtype, 'text'::regtype) AND a.atttypmod = -1
   AND a.attcollation = y.typcollation`

/** What a formula works out for a record, and the type of the column the engine makes for it. */
interface WorkedOut {
  readonly value: string
  readonly made: string
}

/** The query answering a row when some record holds a value other than `value`. */
const otherValueSql = (relation: string, column: string, differs: string): string =>
  `SELECT 1 AS other FROM ${quoteSqlIdentifier(relation)} AS t WHERE t.${quoteSqlIdentifier(column)} IS NOT NULL AND ${differs} LIMIT 1`

/**
 * SQLite compares as it stores: the unary plus takes the result's own affinity
 * away, so the column's is applied to it, and the text `007` is not the number
 * 7. BINARY, so that no collation takes `ana` for `ANA`.
 *
 * A column of another type than the one made for the formula is no sign of a
 * hand: a start that changes the result type beside another edit leaves the
 * column in its first type. Such a column may turn a text into a number, so a
 * number in it is also compared as a text with a result that is one.
 */
const holdsOtherOnSqlite = (
  { tx, source, existingColumns }: Params,
  column: string,
  { value, made }: WorkedOut
): Effect.Effect<boolean, SQLExecutionError> => {
  const held = `t.${quoteSqlIdentifier(column)}`
  const differs = `${held} COLLATE BINARY IS NOT +(${value})`
  const asText = `typeof(${held}) <> 'text' AND typeof(${value}) = 'text' AND CAST(${held} AS TEXT) IS NOT (${value})`
  const ofItsType = existingColumns.get(column)?.dataType.toUpperCase() === made.toUpperCase()
  return executeSQL(
    tx,
    otherValueSql(source, column, ofItsType ? differs : `(${differs} OR (${asText}))`)
  ).pipe(Effect.map((rows) => rows.length > 0))
}

/**
 * Run `read` on PostgreSQL so that nothing of it outlasts it: neither its
 * session settings, nor a failure, which would otherwise end the migration's
 * transaction. Under a savepoint inside a transaction, in one of its own where
 * there is none, as in the dry run.
 */
const undoneOnPostgres = <A>(
  tx: TransactionLike,
  read: Effect.Effect<A, SQLExecutionError>
): Effect.Effect<A, SQLExecutionError> =>
  Effect.gen(function* () {
    const inTransaction = yield* executeSQL(tx, 'SAVEPOINT formula_results').pipe(
      Effect.as(true),
      // effect-swallow: PostgreSQL refuses a savepoint outside a transaction, which is what is asked; inside a failed one, the BEGIN below fails too and is reported.
      Effect.orElseSucceed(() => false)
    )
    if (!inTransaction) yield* executeSQL(tx, 'BEGIN')
    const undo = inTransaction
      ? ['ROLLBACK TO SAVEPOINT formula_results', 'RELEASE SAVEPOINT formula_results']
      : ['ROLLBACK']
    const outcome = yield* Effect.result(read)
    yield* Effect.forEach(undo, (sql) => executeSQL(tx, sql), { discard: true })
    return yield* Effect.fromResult(outcome)
  })

/**
 * The settings the formula triggers work under: a date read as text is the text
 * SQLite stores. And a row a policy would hide fails the read instead.
 */
const READ_SETTINGS = [
  `SET LOCAL TimeZone TO 'UTC'`,
  `SET LOCAL DateStyle TO 'ISO, YMD'`,
  'SET LOCAL row_security TO off',
]

/** A text is compared byte for byte, whatever the collation of the database. */
const holdsOtherOnPostgres = (
  { tx, source }: Params,
  column: string,
  { value, made }: WorkedOut
): Effect.Effect<boolean, SQLExecutionError> =>
  Effect.gen(function* () {
    const [row] = (yield* executeSQL(tx, engineColumnSql(made), [source, column])) as readonly {
      readonly type: string
      readonly collated: boolean
    }[]
    if (row === undefined) return true
    yield* Effect.forEach(READ_SETTINGS, (sql) => executeSQL(tx, sql), { discard: true })
    const bytes = row.collated ? ' COLLATE "C"' : ''
    const stored = `CAST(CAST((${value}) AS ${made}) AS ${row.type})${bytes}`
    const differs = `t.${quoteSqlIdentifier(column)}${bytes} IS DISTINCT FROM ${stored}`
    return (yield* executeSQL(tx, otherValueSql(source, column, differs))).length > 0
  }).pipe((read) => undoneOnPostgres(tx, read))

/** Whether no record holds a value `formula` does not work out; `false` when it cannot be told. */
const holdsOnlyResults = (
  params: Params,
  formula: FormulaField,
  recorded: readonly Field[]
): Effect.Effect<boolean, never> =>
  Effect.gen(function* () {
    const { dialect } = params.tx
    // A formula this engine has no translation for throws.
    const value = yield* Effect.try(() => formulaValueOf(dialect, formula, recorded, 't'))
    const holdsOther = dialect === 'sqlite' ? holdsOtherOnSqlite : holdsOtherOnPostgres
    const made = formulaColumnTypeOf(formula, dialect)
    return !(yield* holdsOther(params, formula.name, { value, made }))
  }).pipe(
    Effect.tapCause((cause) =>
      Effect.logWarning(
        'A formula could not be compared with its column, which counts as typed',
        cause
      )
    ),
    Effect.orElseSucceed(() => false)
  )

/**
 * What becomes of the columns whose formula the edit replaces by a stored field.
 * Costs no query for any other edit.
 */
export const readFormulaResults = (params: Params): Effect.Effect<FormulaResults, never> =>
  Effect.gen(function* () {
    const { tx, table, source } = params
    const recorded = recordedFieldsOf(params)
    if (recorded === undefined) return NO_FORMULA_REPLACED
    const read = yield* Effect.forEach(replacedFormulas(params, recorded), ({ formula, by }) =>
      Effect.gen(function* () {
        const column = formula.name
        if (yield* holdsNoValue(tx, source, column)) return { workedOut: [], notices: [] }
        const field = table.fields.find((candidate) => candidate.name === by)
        const filled = field !== undefined && isFilledByItsColumn(field, params)
        // Under another name, the field can find a column of its own, values included.
        const taken = by !== column && (yield* takesValuesOfItsColumn(params, by))
        const notices = taken ? [] : [newStartNotice(table.name, formula, { by, filled })]
        // The table allows what would be asked: nothing to compare.
        if (table.allowDestructive === true) return { workedOut: [], notices }
        const settled =
          (yield* isGeneratedColumn(tx, source, column)) ||
          (yield* holdsOnlyResults(params, formula, recorded))
        return { workedOut: settled ? [column] : [], notices }
      })
    )
    return {
      workedOut: new Set(read.flatMap((one) => one.workedOut)),
      notices: read.flatMap((one) => one.notices),
    }
  })
