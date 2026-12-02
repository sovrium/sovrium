/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The formulas that read the clock but are computed when the row is saved,
 * found from the schema alone.
 *
 * A formula over plain fields is stored with its row: it is computed when the
 * row is saved and keeps that value until the row is saved again. One that
 * reads `CURRENT_DATE` or `CURRENT_TIMESTAMP` therefore holds the date of the
 * row's last save, not today's — a "days left" that never counts down. A
 * formula that reads a `lookup`, `rollup` or `count`, directly or through
 * another formula, is computed when the row is read instead, and follows the
 * clock. This service names the first kind, so `sovrium validate` can say so.
 */

/** The field kinds whose value is computed when the row is read. */
const READ_TIME_FIELD_TYPES: ReadonlySet<string> = new Set(['lookup', 'rollup', 'count'])

/** A clock read: one of the SQL keywords, or `NOW` called as a function. */
const CLOCK_PATTERN = /\b(CURRENT_TIMESTAMP|CURRENT_DATE)\b|\b(NOW)\s*\(/i

/** The part of a field this service reads. */
export interface ClockFieldShape {
  readonly name: string
  readonly type: string
  readonly formula?: unknown
}

/** The part of an app this service reads. */
export interface ClockAppShape {
  readonly tables?:
    | ReadonlyArray<{ readonly name: string; readonly fields: readonly ClockFieldShape[] }>
    | undefined
}

const formulaOf = (field: ClockFieldShape): string | undefined =>
  field.type === 'formula' && typeof field.formula === 'string' ? field.formula : undefined

/** The clock keyword `formula` reads outside its string literals, upper-cased, if any. */
export const clockReadOf = (formula: string): string | undefined => {
  const withoutLiterals = formula.replace(/'[^']*'|"[^"]*"/g, "''")
  const match = CLOCK_PATTERN.exec(withoutLiterals)
  return (match?.[1] ?? match?.[2])?.toUpperCase()
}

/** Whether `formula` names `fieldName` as a whole word, in any case, anywhere in its text. */
const namesField = (formula: string, fieldName: string): boolean =>
  new RegExp(`\\b${fieldName}\\b`, 'i').test(formula)

/** Whether `formula` names one of `names`. */
const namesOneOf = (formula: string, names: readonly string[]): boolean =>
  names.some((name) => namesField(formula, name))

/**
 * The formulas of `fields` computed when the row is read, by name as declared:
 * those whose text names a `lookup`, `rollup` or `count` field, directly or
 * through another such formula (a fixed point over the formula-to-formula
 * references). A name counts wherever it stands in the text, inside quotes
 * included.
 *
 * This is THE definition of a read-time formula: the database's column
 * generators decide with it where a formula is computed, and every reader of
 * the schema asks it, so the two never disagree.
 */
export const formulasComputedAtRead = (fields: readonly ClockFieldShape[]): ReadonlySet<string> => {
  const formulas = fields.flatMap((field) => {
    const formula = formulaOf(field)
    return formula === undefined ? [] : [{ name: field.name, formula }]
  })
  const linked = fields
    .filter((field) => READ_TIME_FIELD_TYPES.has(field.type))
    .map((field) => field.name)
  const expand = (current: ReadonlySet<string>): ReadonlySet<string> => {
    const next = new Set([
      ...current,
      ...formulas
        .filter(({ formula }) => namesOneOf(formula, [...current]))
        .map(({ name }) => name),
    ])
    return next.size === current.size ? next : expand(next)
  }
  return expand(
    new Set(formulas.filter(({ formula }) => namesOneOf(formula, linked)).map(({ name }) => name))
  )
}

/** {@link formulasComputedAtRead}, each name in lower case. */
export const readTimeFormulas = (fields: readonly ClockFieldShape[]): ReadonlySet<string> =>
  new Set([...formulasComputedAtRead(fields)].map((name) => name.toLowerCase()))

/**
 * One notice per `formula` field that reads the clock and is computed when
 * its row is saved. Tables and fields in declaration order.
 */
export const savedClockFormulaNotices = (app: ClockAppShape): readonly string[] =>
  (app.tables ?? []).flatMap((table) => {
    const readTime = readTimeFormulas(table.fields)
    return table.fields.flatMap((field) => {
      const formula = formulaOf(field)
      const clock = formula === undefined ? undefined : clockReadOf(formula)
      return clock === undefined || readTime.has(field.name.toLowerCase())
        ? []
        : [
            `Formula "${field.name}" on table "${table.name}" reads the clock (${clock}): its value is computed when the row is saved and does not change until the row is saved again.`,
          ]
    })
  })
