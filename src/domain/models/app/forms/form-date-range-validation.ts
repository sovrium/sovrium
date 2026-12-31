/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Refuse a date range a form cannot ask, naming the form and the field, when
 * the config is read (`sovrium validate` and `start` alike):
 *
 *  - `rangeEnd` on a table field whose own column is not a `date` column;
 *  - `rangeEnd` naming a column of the table that is not a `date` column (or
 *    no column at all);
 *  - `rangeEnd` naming the field's own column;
 *  - `rangeEnd` naming a column another field of the form asks too;
 *  - a condition, a calculation or a recall reading a date range, whose answer
 *    is two dates, not one value to compare, count or print;
 *  - a standalone date range that `submitTo.mapping` writes into one column,
 *    which cannot hold two dates.
 */

import { recalledNames } from './form-answer-recall-service'
import { calculationReferences, parseCalculationFormula } from './form-calculation-service'

/** A condition as the config writes it: one rule, or rules joined by `and` / `or`. */
type ConditionShape =
  | { readonly field: string; readonly operator?: string; readonly value?: unknown }
  | { readonly and: ReadonlyArray<ConditionShape> }
  | { readonly or: ReadonlyArray<ConditionShape> }

interface RangeFieldShape {
  readonly kind: string
  readonly column?: string
  readonly name?: string
  readonly inputType?: string
  readonly rangeEnd?: string
  readonly label?: string
  readonly helpText?: string
  readonly placeholder?: string
  readonly formula?: string
  readonly cases?: ReadonlyArray<{ readonly when: ConditionShape; readonly formula: string }>
  readonly visibleWhen?: ConditionShape
  readonly requiredWhen?: ConditionShape
  readonly enabledWhen?: ConditionShape
  readonly options?: ReadonlyArray<unknown>
}

interface RangeStepShape {
  readonly id: string
  readonly title?: string
  readonly description?: string
  readonly visibleWhen?: ConditionShape
  readonly goToWhen?: ReadonlyArray<{ readonly when: ConditionShape }>
}

interface RangeFormShape {
  readonly name: string
  readonly submitTo?: { readonly table?: string; readonly mapping?: unknown }
  readonly fields?: ReadonlyArray<RangeFieldShape>
  readonly steps?: ReadonlyArray<RangeStepShape>
}

interface RangeTableShape {
  readonly name: string
  readonly fields?: ReadonlyArray<{ readonly name: string; readonly type?: string }>
}

/** The name a field's answer is posted under. */
const answerNameOf = (field: RangeFieldShape): string | undefined =>
  field.kind === 'table-field' ? field.column : field.name

/** True when the table holds a `date` column of that name. */
const isDateColumn = (table: RangeTableShape | undefined, name: string | undefined): boolean =>
  table?.fields?.some((column) => column.name === name && column.type === 'date') === true

/** Why a table field's `rangeEnd` cannot be asked, if it cannot. */
const rangeEndRefusal = (
  form: RangeFormShape,
  field: RangeFieldShape,
  table: RangeTableShape | undefined
): string | undefined => {
  const { column, rangeEnd } = field
  if (field.kind !== 'table-field' || rangeEnd === undefined || column === undefined) {
    return undefined
  }
  return columnsRefusal(form, { column, rangeEnd }, table)
}

/** Why a range's two columns cannot be asked: not two dates, the same column, or one asked twice. */
const columnsRefusal = (
  form: RangeFormShape,
  { column, rangeEnd }: { readonly column: string; readonly rangeEnd: string },
  table: RangeTableShape | undefined
): string | undefined => {
  const where = `Form '${form.name}': field '${column}' sets rangeEnd`
  const tableName = table?.name ?? form.submitTo?.table ?? ''
  if (!isDateColumn(table, column)) {
    return `${where}, but '${column}' is not a date column of table '${tableName}'`
  }
  if (rangeEnd === column) return `${where} to its own column`
  if (!isDateColumn(table, rangeEnd)) {
    return `${where} '${rangeEnd}', which is not a date column of table '${tableName}'`
  }
  const asked = (form.fields ?? []).some((other) => answerNameOf(other) === rangeEnd)
  return asked ? `${where} '${rangeEnd}', which another field of the form also asks` : undefined
}

/** Every field name a condition reads. */
const conditionReads = (condition: ConditionShape | undefined): ReadonlyArray<string> => {
  if (condition === undefined) return []
  if ('and' in condition) return condition.and.flatMap(conditionReads)
  if ('or' in condition) return condition.or.flatMap(conditionReads)
  return [condition.field]
}

/** Every field name a calculation formula reads; none when it cannot be read (refused elsewhere). */
const formulaReads = (formula: string | undefined): ReadonlyArray<string> => {
  if (formula === undefined) return []
  const parsed = parseCalculationFormula(formula)
  return 'error' in parsed ? [] : calculationReferences(parsed)
}

/** An option's condition, whichever shape the option is written in. */
const optionCondition = (option: unknown): ConditionShape | undefined =>
  typeof option === 'object' && option !== null
    ? (option as { readonly visibleWhen?: ConditionShape }).visibleWhen
    : undefined

/** Every answer a field reads: in its conditions, its options', its formula and its words. */
const fieldReads = (field: RangeFieldShape): ReadonlyArray<string> => [
  ...[field.visibleWhen, field.requiredWhen, field.enabledWhen].flatMap(conditionReads),
  ...(field.options ?? []).flatMap((option) => conditionReads(optionCondition(option))),
  ...formulaReads(field.formula),
  ...(field.cases ?? []).flatMap((entry) => [
    ...conditionReads(entry.when),
    ...formulaReads(entry.formula),
  ]),
  ...[field.label, field.helpText, field.placeholder].flatMap(recalledNames),
]

/** Every answer a step reads: in its conditions and its words. */
const stepReads = (step: RangeStepShape): ReadonlyArray<string> => [
  ...conditionReads(step.visibleWhen),
  ...(step.goToWhen ?? []).flatMap((rule) => conditionReads(rule.when)),
  ...[step.title, step.description].flatMap(recalledNames),
]

/** The names of the form's date-range questions. */
const rangeNamesOf = (form: RangeFormShape): ReadonlySet<string> =>
  new Set(
    (form.fields ?? []).flatMap((field) => {
      const isRange =
        (field.kind === 'table-field' && field.rangeEnd !== undefined) ||
        (field.kind === 'standalone' && field.inputType === 'date-range')
      const name = answerNameOf(field)
      return isRange && name !== undefined ? [name] : []
    })
  )

/** The first field or step of the form reading a date range, named in the refusal. */
const rangeReadRefusal = (form: RangeFormShape): string | undefined => {
  const ranges = rangeNamesOf(form)
  if (ranges.size === 0) return undefined
  const readers = [
    ...(form.fields ?? []).map((field) => ({
      who: `field '${answerNameOf(field) ?? field.kind}'`,
      reads: fieldReads(field),
    })),
    ...(form.steps ?? []).map((step) => ({ who: `step '${step.id}'`, reads: stepReads(step) })),
  ]
  return readers.reduce<string | undefined>((found, reader) => {
    if (found !== undefined) return found
    const range = reader.reads.find((name) => ranges.has(name))
    return range === undefined
      ? undefined
      : `Form '${form.name}': ${reader.who} reads '${range}', a date range, which a condition, a calculation or a recall cannot read`
  }, undefined)
}

/** A standalone date range that `submitTo.mapping` writes into one column, named in the refusal. */
const mappedRangeRefusal = (form: RangeFormShape): string | undefined => {
  const mapping = form.submitTo?.mapping
  if (typeof mapping !== 'object' || mapping === null) return undefined
  const columns = mapping as Readonly<Record<string, unknown>>
  const range = (form.fields ?? []).find(
    (field) =>
      field.kind === 'standalone' &&
      field.inputType === 'date-range' &&
      field.name !== undefined &&
      typeof columns[field.name] === 'string'
  )
  if (range?.name === undefined) return undefined
  return `Form '${form.name}': question '${range.name}' is a date range, which submitTo.mapping cannot write into the one column '${String(columns[range.name])}'; ask it as a table field with rangeEnd`
}

/** The first date range a form cannot ask, or nothing. */
export const validateFormDateRanges = (
  forms: ReadonlyArray<RangeFormShape>,
  tables: ReadonlyArray<RangeTableShape>
): string | undefined =>
  forms.reduce<string | undefined>((found, form) => {
    if (found !== undefined) return found
    const table = tables.find((candidate) => candidate.name === form.submitTo?.table)
    const fieldRefusal = (form.fields ?? []).reduce<string | undefined>(
      (refused, field) => refused ?? rangeEndRefusal(form, field, table),
      undefined
    )
    return fieldRefusal ?? mappedRangeRefusal(form) ?? rangeReadRefusal(form)
  }, undefined)
