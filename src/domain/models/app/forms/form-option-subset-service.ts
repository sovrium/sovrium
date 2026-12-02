/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The pure half of a table field that offers only some of its select column's
 * options: which choices it serves, and which submitted value it withholds.
 *
 * A table field bound to a `single-select` or `multi-select` column may list
 * the values it offers in `options`. The list is an allow-list: it is served in
 * the order written, a `label` renames an option on this form only, and a value
 * the column holds but the list leaves out is neither served nor accepted. The
 * submit path refuses such a value exactly as it refuses a value the column does
 * not hold, so its answer does not tell the two apart. A standalone `select`,
 * `multi-select` or `radio` question's `options` are an allow-list the same
 * way: a posted value outside them is refused with the same answer.
 *
 * The shapes are structural, like the rest of the forms helpers, so this module
 * takes no `tables` import (feature isolation).
 */

import { toFieldValue } from './form-field-helpers'
import {
  conditionValuesOf,
  evaluateVisibleWhen,
  type ConditionValues,
} from './visible-when-evaluator'
import type { VisibleWhenCondition } from './visible-when'

/** One choice a field lists: the value it stores, and the text it shows on this form. */
export interface FormChoiceShape {
  readonly value: string
  readonly label?: string
}

/** One resolved choice: the value stored, and the text shown. */
export interface OfferedChoice {
  readonly value: string
  readonly label: string
}

/** The column types whose options a table field may narrow. */
export const NARROWABLE_COLUMN_TYPES: ReadonlySet<string> = new Set([
  'single-select',
  'multi-select',
])

/**
 * The choices a field serves: every choice of its column when it lists none,
 * otherwise the listed ones the column holds, in the order listed, each named by
 * the field's own `label` (passed through `translate`) or else by the column's.
 *
 * @param columnChoices - The column's options, resolved to `{ value, label }`; none passes through.
 * @param allowList - The field's `options`, when it declares any.
 * @param translate - Resolves a field-level label (it may be a `$t:` key).
 */
export const offeredChoices = <Choices extends ReadonlyArray<OfferedChoice> | undefined>(
  columnChoices: Choices,
  allowList: ReadonlyArray<FormChoiceShape> | undefined,
  translate: (label: string) => string
): Choices | ReadonlyArray<OfferedChoice> => {
  if (columnChoices === undefined || allowList === undefined) return columnChoices
  return allowList.flatMap((choice) => {
    const own = columnChoices.find((candidate) => candidate.value === choice.value)
    if (own === undefined) return []
    return [
      {
        value: choice.value,
        label: choice.label === undefined ? own.label : translate(choice.label),
      },
    ]
  })
}

/** The parts of a form field the submit check reads. */
interface SubmittedFieldShape {
  readonly kind: string
  readonly column?: string
  readonly name?: string
  readonly inputType?: string
  readonly options?: ReadonlyArray<
    FormChoiceShape & { readonly visibleWhen?: VisibleWhenCondition }
  >
  /** An Other choice: a text no option offers is the respondent's own answer. */
  readonly other?: unknown
}

/** The standalone choice questions whose `options` are an allow-list. */
const CHOICE_INPUT_TYPES: ReadonlySet<string> = new Set(['select', 'multi-select', 'radio'])

/**
 * The name a field's answer is checked under: a table field's column when it
 * lists `options`, and a standalone choice question's name when it lists them,
 * whether or not an option carries a condition (`visibleWhen`); nothing for
 * any other.
 */
const checkedNameOf = (field: SubmittedFieldShape): string | undefined => {
  if (field.options === undefined) return undefined
  if (field.kind === 'table-field') return field.column
  return field.kind === 'standalone' && CHOICE_INPUT_TYPES.has(field.inputType ?? '')
    ? field.name
    : undefined
}

/** The values the field offers on these answers: each option whose condition holds. */
const offeredValuesOf = (
  field: SubmittedFieldShape,
  values: ConditionValues
): ReadonlySet<string> =>
  new Set(
    (field.options ?? [])
      .filter(
        (option) =>
          option.visibleWhen === undefined || evaluateVisibleWhen(option.visibleWhen, values)
      )
      .map((option) => option.value)
  )

/**
 * The submitted values of one answer, as text; nothing for an empty answer. A
 * standalone `multi-select` answered in one piece of text holds the comma list
 * its default or prefill is written as (the page draws it split the same way),
 * unless that whole text is one of its options.
 */
const answeredValues = (
  field: SubmittedFieldShape,
  answer: unknown,
  offered: ReadonlySet<string>
): readonly string[] => {
  if (answer === undefined || answer === null || answer === '') return []
  if (Array.isArray(answer)) return answer.filter((item) => item !== '').map(String)
  const text = String(answer)
  if (field.kind !== 'standalone' || field.inputType !== 'multi-select' || offered.has(text)) {
    return [text]
  }
  return text
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry !== '')
}

/**
 * The first field whose answer carries a value its `options` leave out, or
 * withdraw on these answers (an option whose `visibleWhen` does not hold),
 * with the first such value, or `undefined` when every answer is offered. A
 * withdrawn option is refused exactly as one the field does not offer.
 *
 * @param fields - The form's fields.
 * @param body - The submitted answers, keyed by each field's submit identifier.
 * @param clocks - The form's time questions, which a condition reads as a time of day.
 */
export const findWithheldChoice = (
  fields: ReadonlyArray<SubmittedFieldShape>,
  body: Readonly<Record<string, unknown>>,
  clocks: ReadonlyArray<string>
): { readonly column: string; readonly value: string } | undefined => {
  const values = conditionValuesOf(
    Object.fromEntries(
      fields.flatMap((field) => {
        const name = field.kind === 'table-field' ? field.column : field.name
        return name === undefined || !Object.hasOwn(body, name)
          ? []
          : [[name, toFieldValue(body[name])] as const]
      })
    ),
    clocks
  )
  return fields.reduce<{ readonly column: string; readonly value: string } | undefined>(
    (found, field) => {
      if (found !== undefined) return found
      const name = checkedNameOf(field)
      if (name === undefined || !Object.hasOwn(body, name)) return undefined
      const offered = offeredValuesOf(field, values)
      // With an Other choice, only an option its condition withdraws is withheld.
      const options = new Set((field.options ?? []).map((option) => option.value))
      const value = answeredValues(field, body[name], offered).find(
        (answer) => !offered.has(answer) && (field.other === undefined || options.has(answer))
      )
      return value === undefined ? undefined : { column: name, value }
    },
    undefined
  )
}
