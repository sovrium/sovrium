/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Refuse, when the config is read, what the endings of a form cannot honour,
 * naming the form and the ending's position:
 *
 *  - an ending whose condition names something the form does not answer: an
 *    unknown name, a section heading, a field of another form;
 *  - an ending whose success breaks the rules the form's own `onSuccess`
 *    keeps (`formOnSuccessConflict`: `close` beside a success page, …).
 *
 * The mailed copy (`answerCopy`) names no question: it goes to the
 * respondent's own confirmed account, so there is nothing of it to judge here.
 *
 * More than 20 endings is the schema's refusal.
 */

import { QUIZ_VARIABLES, quizTokensOf } from './form-quiz-service'
import { formOnSuccessConflict, type FormOnSuccess } from './on-success'

interface EndingsFieldShape {
  readonly kind: string
  readonly column?: string
  readonly name?: string
}

interface EndingsFormShape {
  readonly name: string
  readonly fields?: ReadonlyArray<EndingsFieldShape>
  readonly endings?: ReadonlyArray<{ readonly when: unknown; readonly onSuccess: unknown }>
  readonly onSuccess?: unknown
  /** A quiz's `$score`, `$maxScore` and `$outcome` are names an ending may test. */
  readonly quiz?: unknown
}

/** The name a field is answered (and read by a condition) under; a section has none. */
const answeredName = (field: EndingsFieldShape): string | undefined =>
  field.kind === 'table-field' ? field.column : field.kind === 'section' ? undefined : field.name

/** Every field a condition tree names, under `and` / `or` at any depth. */
const namedFields = (condition: unknown): readonly string[] => {
  if (typeof condition !== 'object' || condition === null) return []
  if (Array.isArray(condition)) return condition.flatMap(namedFields)
  const node = condition as Readonly<Record<string, unknown>>
  const own = typeof node['field'] === 'string' ? [node['field']] : []
  return [...own, ...namedFields(node['and']), ...namedFields(node['or'])]
}

/** The first refusal one ending meets, if any. */
const endingRefusal = (
  form: EndingsFormShape,
  ending: { readonly when: unknown; readonly onSuccess: unknown },
  position: number,
  names: ReadonlySet<string>
): string | undefined => {
  const where = `Form "${form.name}": ending ${String(position)}`
  const unknown = namedFields(ending.when).find((name) => !names.has(name))
  if (unknown !== undefined) {
    return `${where} names "${unknown}", which is not a field of the form; a condition reads an answer of the form, not a section or a field of another form`
  }
  const conflict = formOnSuccessConflict(ending.onSuccess as FormOnSuccess)
  return conflict === true ? undefined : `${where}: ${conflict}`
}

/**
 * A success message printing `{{$score}}`, `{{$maxScore}}` or `{{$outcome}}` on
 * a form without `quiz`, which has nothing to print there.
 */
const quizTokenRefusal = (form: EndingsFormShape): string | undefined => {
  if (form.quiz !== undefined) return undefined
  const printed = quizTokensOf(
    JSON.stringify([form.onSuccess, ...(form.endings ?? []).map((e) => e.onSuccess)])
  )[0]
  return printed === undefined
    ? undefined
    : `Form "${form.name}": a success message prints {{${printed}}}, which only a form with a quiz has`
}

/** The first refusal one form's endings meet, if any. */
const formRefusal = (form: EndingsFormShape): string | undefined => {
  const names = new Set([
    ...(form.fields ?? []).flatMap((field) => {
      const name = answeredName(field)
      return name === undefined ? [] : [name]
    }),
    ...(form.quiz === undefined ? [] : QUIZ_VARIABLES),
  ])
  return (
    (form.endings ?? [])
      .map((entry, index) => endingRefusal(form, entry, index + 1, names))
      .find((refusal) => refusal !== undefined) ?? quizTokenRefusal(form)
  )
}

/** The first refusal among `forms`, or `undefined` when there is none. */
export const validateFormEndings = (forms: ReadonlyArray<EndingsFormShape>): string | undefined =>
  forms.reduce<string | undefined>((found, form) => found ?? formRefusal(form), undefined)

/**
 * Every form whose `answerCopy` still names a question to mail the copy to
 * (`{ emailField }`), named before the schema decodes the config: the copy
 * now goes only to the respondent's own confirmed account, so `answerCopy`
 * is a switch, and the decode's own refusal would name the form by its index.
 */
export const refuseAnswerCopyRecipients = (config: unknown): readonly string[] => {
  const forms = (config as { readonly forms?: unknown } | null)?.forms
  return (Array.isArray(forms) ? forms : []).flatMap((form: unknown) => {
    const { name, answerCopy } = (form ?? {}) as {
      readonly name?: unknown
      readonly answerCopy?: unknown
    }
    return typeof answerCopy === 'object' && answerCopy !== null
      ? [
          `Form "${String(name)}": answerCopy no longer names a question to mail the copy to; write \`answerCopy: true\`, and the copy goes to the signed-in respondent's own confirmed address`,
        ]
      : []
  })
}
