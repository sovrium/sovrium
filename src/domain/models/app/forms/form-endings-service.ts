/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Which ending a submission is shown (`forms[].endings`): the first whose
 * condition holds on the answers the server accepted, calculations included,
 * a field hidden by its condition read as empty (it was never kept). Chosen
 * on the server only: the position it names is the one the browser draws,
 * and nothing the browser sends can name another.
 */

import { buildConditionValueMap, toFieldValue } from './form-field-helpers'
import { QUIZ_VARIABLES } from './form-quiz-service'
import { evaluateVisibleWhen, type ConditionValues } from './visible-when-evaluator'
import type { Form } from './form'
import type { FormOnSuccess } from './on-success'

type EndingsForm = Pick<Form, 'fields' | 'endings' | 'onSuccess'>

/**
 * The answers a condition reads: every answered field, calculations included,
 * and a quiz's grade (`$score`, `$maxScore`, `$outcome`), which the server
 * computed and adds to the answers before an ending is chosen; `clocks` are the
 * form's time questions, which compare as a time of day.
 */
const endingValues = (
  form: Readonly<EndingsForm>,
  answers: Readonly<Record<string, unknown>>,
  clocks: ReadonlyArray<string>
): ConditionValues => ({
  ...buildConditionValueMap(form, answers, clocks),
  ...Object.fromEntries(
    QUIZ_VARIABLES.flatMap((name) =>
      Object.hasOwn(answers, name) ? [[name, toFieldValue(answers[name])] as const] : []
    )
  ),
  ...Object.fromEntries(
    form.fields.flatMap((field) =>
      field.kind === 'calculation' && field.name in answers
        ? [[field.name, toFieldValue(answers[field.name])] as const]
        : []
    )
  ),
})

/**
 * The position (from 1) of the first ending whose condition holds on the
 * accepted `answers`, or `undefined` when the form has none or none holds and
 * its own `onSuccess` applies. `clocks` are the form's time questions
 * (`timeQuestionsOf`), a table field over a `time` column included.
 */
export const chosenEndingOf = (
  form: Readonly<EndingsForm>,
  answers: Readonly<Record<string, unknown>>,
  clocks: ReadonlyArray<string>
): number | undefined => {
  const endings = form.endings ?? []
  if (endings.length === 0) return undefined
  const values = endingValues(form, answers, clocks)
  const at = endings.findIndex((ending) => evaluateVisibleWhen(ending.when, values))
  return at < 0 ? undefined : at + 1
}

/**
 * The success an ending position shows: that ending's, else (no position, or
 * one the form does not have) the form's own `onSuccess`.
 */
export const successOfEnding = (
  form: Readonly<Pick<Form, 'endings' | 'onSuccess'>>,
  ending: number | undefined
): FormOnSuccess | undefined =>
  (ending === undefined ? undefined : form.endings?.[ending - 1]?.onSuccess) ?? form.onSuccess

/**
 * The ending position a page address names (`?ending=2` beside `?submitted=`),
 * read only when it is one the form has: what a page drawn back after a post
 * without JavaScript shows. A position the address invents shows nothing new:
 * it only names one of the form's own endings, which its config already holds.
 */
export const endingOfAddress = (
  form: Readonly<Pick<Form, 'endings'>>,
  value: string | undefined
): number | undefined => {
  if (value === undefined || !/^\d{1,2}$/.test(value)) return undefined
  const at = Number(value)
  return at >= 1 && at <= (form.endings?.length ?? 0) ? at : undefined
}
