/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  formulaCallsStableFunction,
  formulaConvertsChosenDate,
  formulaNeedsUtcSession,
} from './formula-postgres-stability'
import { translateFormula } from './formula-translation'
import {
  getFormulaFieldsNeedingTrigger,
  getViewComputedFormulaFields,
  isFormulaVolatile,
} from './formula-utils'

type FieldLike = { readonly name: string; readonly type: string }

/** The formula a field holds, when the table's own row computes it. */
const rowFormulaOf = (field: FieldLike, inView: ReadonlySet<string>): string | undefined => {
  const { formula } = field as { readonly formula?: unknown }
  const inRow = field.type === 'formula' && !inView.has(field.name)
  return inRow && typeof formula === 'string' ? formula : undefined
}

/**
 * Whether a table holds a formula that the row trigger computes ONLY because
 * it converts a date some expression gives (`formula-date-conversions.ts`).
 * The trigger function of such a table reads dates in UTC like the others.
 *
 * A formula of that shape the trigger already computed for another reason (a
 * clock read, a formula beside it, a function PostgreSQL marks stable) does
 * not count: its table starts without it, and its trigger function keeps the
 * text it has in the databases that hold it.
 */
const holdsChosenDateFormula = (fields: readonly FieldLike[]): boolean => {
  const inView = getViewComputedFormulaFields(fields)
  return fields.some((field) => {
    const formula = rowFormulaOf(field, inView)
    if (formula === undefined || !formulaConvertsChosenDate(formula, fields)) return false
    // On SQLite the set holds the formulas that read one another, and nothing else.
    const chained = getFormulaFieldsNeedingTrigger('sqlite', fields).has(field.name)
    return !(
      chained ||
      formulaCallsStableFunction(formula) ||
      isFormulaVolatile(translateFormula('postgres', formula, fields))
    )
  })
}

/**
 * Whether PostgreSQL computes `formulas`, some of those of a table holding
 * `fields`, with the session pinned to UTC and ISO dates: one of them needs
 * it, or the table's trigger function is pinned for a date an expression gives.
 */
export const formulasReadInUtc = (
  formulas: readonly { readonly formula: string }[],
  fields: readonly FieldLike[]
): boolean =>
  formulas.some(({ formula }) => formulaNeedsUtcSession(formula, fields)) ||
  holdsChosenDateFormula(fields)
