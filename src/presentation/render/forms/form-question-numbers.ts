/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Question numbers (`display.questionNumbers`): « 1. » before each question's
 * label, counting only the questions the respondent is shown, in the order they
 * are drawn, across the steps of her path. A table field, a standalone question
 * and a signature are questions; a section, a hidden field and a calculation
 * are not. The runtime renumbers live when a condition shows or hides one, from
 * the same starting count the server wrote on the step.
 */

import { stepPathOf } from '@/domain/models/app/forms/multi-step-flow'
import type { ResolvedFormField } from './form-resolved-field'
import type { Form } from '@/domain/models/app/forms'

type FieldValues = Parameters<typeof stepPathOf>[1]

/** The kinds a respondent answers. */
const QUESTION_KINDS: ReadonlySet<string> = new Set(['table-field', 'standalone', 'signature'])

/** The names the form's questions are resolved under (`column` for a table field). */
const questionNamesOf = (form: Readonly<Form>): ReadonlySet<string> =>
  new Set(
    form.fields.flatMap((field) => {
      if (!QUESTION_KINDS.has(field.kind)) return []
      const name = field.kind === 'table-field' ? field.column : (field as { name?: string }).name
      return name === undefined ? [] : [name]
    })
  )

/** Whether a resolved field takes a number: a question, not hidden, not read-only. */
const numberable =
  (questions: ReadonlySet<string>) =>
  (field: ResolvedFormField): boolean =>
    questions.has(field.name) &&
    !field.hidden &&
    field.readOnly !== true &&
    field.inputElement !== 'section'

/** The fields of each step, in drawn order: the path's steps first, then any other. */
const drawnSteps = (
  form: Readonly<Form>,
  fields: ReadonlyArray<ResolvedFormField>,
  values: FieldValues
): ReadonlyArray<{ readonly id: string; readonly fields: ReadonlyArray<ResolvedFormField> }> => {
  const steps = form.steps ?? []
  const path = stepPathOf(form, values)
  const ordered = [
    ...path.flatMap((id) => steps.filter((step) => step.id === id)),
    ...steps.filter((step) => !path.includes(step.id)),
  ]
  return ordered.map((step) => ({
    id: step.id,
    fields: fields.filter((field) => step.fields.includes(field.name)),
  }))
}

/**
 * The fields with their number, when the form numbers its questions: the ones
 * shown (not hidden by a condition on `values`) numbered from 1 in drawn order,
 * across the steps of the respondent's path on a multi-step form; a question a
 * condition hides takes minus the number it would take there (its label keeps
 * an empty slot the runtime fills when it appears). Unchanged otherwise.
 */
export const withQuestionNumbers = (
  form: Readonly<Form>,
  fields: ReadonlyArray<ResolvedFormField>,
  values: FieldValues
): ReadonlyArray<ResolvedFormField> => {
  if (form.display?.questionNumbers !== true) return fields
  const isNumbered = numberable(questionNamesOf(form))
  const sequence =
    form.layout === 'multi-step' && form.steps !== undefined
      ? drawnSteps(form, fields, values).flatMap((step) => step.fields)
      : fields
  const numbers = sequence
    .filter(isNumbered)
    .reduce<{ readonly next: number; readonly byName: ReadonlyMap<string, number> }>(
      (acc, field) =>
        field.conditionHidden === true
          ? { next: acc.next, byName: new Map([...acc.byName, [field.name, -acc.next]]) }
          : { next: acc.next + 1, byName: new Map([...acc.byName, [field.name, acc.next]]) },
      { next: 1, byName: new Map() }
    ).byName
  return fields.map((field) => {
    const questionNumber = numbers.get(field.name)
    return questionNumber === undefined ? field : { ...field, questionNumber }
  })
}

/**
 * Where a step's numbers start counting from: the questions shown before it,
 * read off its first numbered question (a hidden one carries the number it
 * would take). `undefined` for a step that numbers nothing.
 */
export const questionNumbersFromOf = (
  stepFields: ReadonlyArray<ResolvedFormField>
): number | undefined => {
  const first = stepFields.find((field) => field.questionNumber !== undefined)
  return first?.questionNumber === undefined ? undefined : Math.abs(first.questionNumber) - 1
}
