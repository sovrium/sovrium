/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The formulas a table's validations read, and what working them out takes.
 *
 * A formula is a value the database computes as the write lands: a rule judged
 * before that would read the one of the row as it was, and a create has none.
 * So the rule gate has each formula worked out, by the database itself, on the
 * record as the write leaves it, and judges the rules on the answer.
 *
 * A formula reading a `count`, a `rollup` or a `lookup` is worked out on an
 * update from what the record holds of them, and left empty on a create: they
 * read other records, which the write does not touch.
 */

import { ruleColumnsOf, rowBeforeFormulas, rulesOf } from './business-rule-service'
import { formulasComputedAtRead } from './formula-clock-notice-service'
import type { RuleJudgement } from './business-rule-service'
import type { App } from '@/domain/models/app'

type Row = Readonly<Record<string, unknown>>

type AppTable = NonNullable<App['tables']>[number]

/** Formulas to work out in the database: each named formula of `table`, on each of `rows`. */
export interface FormulaAsk {
  readonly table: AppTable
  readonly formulas: readonly string[]
  /** The values the formulas read, by field; a field left out is empty. */
  readonly rows: readonly Row[]
}

/** One write as the formulas are worked out for it. */
export type FormulaWrite = Pick<RuleJudgement, 'op' | 'change'> & { readonly existing?: Row }

/** The formulas the validations of `table` read, none for a table without such a rule. */
export const ruledFormulasOf = (table: AppTable | undefined): readonly string[] => {
  const validations = rulesOf(table).filter((rule) => rule.kind === 'validate')
  if (table === undefined || validations.length === 0) return []
  const read = new Set(ruleColumnsOf({ ...table, rules: validations }))
  return table.fields
    .filter((field) => field.type === 'formula' && read.has(field.name))
    .map((field) => field.name)
}

/** Whether `write` stores values a formula is worked out on. */
const storesValues = (write: FormulaWrite): boolean =>
  write.op === 'create' || (write.op === 'update' && write.existing !== undefined)

/**
 * What to work out so the validations of `table` can judge `writes`, one row
 * per write in their order, or `undefined` when no formula is to be worked out.
 */
export const formulaAskOf = (
  table: AppTable | undefined,
  writes: readonly FormulaWrite[],
  userId: string
): FormulaAsk | undefined => {
  const formulas = ruledFormulasOf(table)
  if (table === undefined || formulas.length === 0 || !writes.some(storesValues)) return undefined
  return {
    table,
    formulas,
    rows: writes.map((write) =>
      storesValues(write)
        ? rowBeforeFormulas(table, { ...write, existing: write.existing ?? {} }, userId)
        : {}
    ),
  }
}

/**
 * `writes` with the formulas worked out for each, `worked` answering
 * {@link formulaAskOf}'s rows in their order.
 */
export const withFormulas = <W extends FormulaWrite>(
  table: AppTable | undefined,
  writes: readonly W[],
  worked: readonly Row[] | undefined
): readonly (W & { readonly formulas?: Row })[] => {
  if (table === undefined || worked === undefined) return writes
  const computedAtRead = formulasComputedAtRead(table.fields)
  return writes.map((write, index) => {
    const row = worked[index]
    if (row === undefined || !storesValues(write)) return write
    const known = Object.entries(row).filter(
      ([name]) => write.op !== 'create' || !computedAtRead.has(name)
    )
    return { ...write, formulas: Object.fromEntries(known) }
  })
}
