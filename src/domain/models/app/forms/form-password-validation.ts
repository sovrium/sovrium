/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { passwordQuestionsOf, type PasswordQuestion } from './form-password-answer-service'

/**
 * Where a password question (`inputType: password`) may sit, checked when the
 * config is read, each refusal naming the form and the question. A password is
 * kept only as a hash in a write-only column of the form's table and is never
 * read back, so the form must write a table, the question must write a
 * single-line text column declared `writeOnly: true`, and nothing of the form
 * may read the answer: no `prefill`, `prefetch` or `defaultValue`, no recall in a message, an
 * ending or a results summary, no `quiz`, no `visibleWhen`, `requiredWhen` or
 * `enabledWhen`, no ending's `when`, no calculation, and no automation's
 * `revealWriteOnly` naming its column (refused on the automation's side too,
 * by `trigger-reveal-validation.ts`). A colour question is not graded by
 * `quiz` either.
 */

/** A form field as these rules read it. */
interface CheckedField {
  readonly kind: string
  readonly name?: string | undefined
  readonly column?: string | undefined
  readonly inputType?: string | undefined
  readonly formula?: string | undefined
  readonly defaultValue?: unknown
  readonly label?: unknown
  readonly helpText?: unknown
  readonly visibleWhen?: unknown
  readonly requiredWhen?: unknown
  readonly enabledWhen?: unknown
}

/** A form as these rules read it. */
interface CheckedForm {
  readonly name: string
  readonly submitTo: {
    readonly table?: string | undefined
    readonly mapping?: Readonly<Record<string, string>> | undefined
  }
  readonly fields?: readonly CheckedField[] | undefined
  readonly steps?: readonly object[] | undefined
  readonly prefill?: Readonly<Record<string, unknown>> | undefined
  readonly prefetch?: unknown
  readonly onSuccess?: unknown
  readonly endings?: unknown
  readonly results?: { readonly questions?: readonly { readonly name: string }[] } | undefined
  readonly quiz?: { readonly questions: readonly { readonly name: string }[] } | undefined
}

/** An automation as these rules read it: the write-only columns it reveals. */
interface CheckedAutomation {
  readonly name: string
  readonly triggers?: readonly unknown[]
}

/** The `table.field` entries a trigger's `revealWriteOnly` names; none on a trigger without one. */
const revealedBy = (trigger: unknown): readonly unknown[] => {
  const entries = (trigger as { readonly revealWriteOnly?: unknown }).revealWriteOnly
  return Array.isArray(entries) ? entries : []
}

/** A table as these rules read it. */
interface CheckedTable {
  readonly name: string
  readonly fields?: readonly {
    readonly name: string
    readonly type?: string | undefined
    readonly writeOnly?: boolean | undefined
  }[]
}

/** Whether `part` of the config prints `{{name}}`. */
const recalls = (part: unknown, name: string): boolean =>
  part !== undefined && new RegExp(`\\{\\{\\s*${name}\\s*\\}\\}`).test(JSON.stringify(part))

/** Whether `part` of the config holds a condition reading the answer `name`. */
const testsAnswer = (part: unknown, name: string): boolean =>
  part !== undefined && JSON.stringify(part).includes(`"field":${JSON.stringify(name)}`)

/** Whether a calculation's formula names the answer `name`. */
const calculates = (formula: string | undefined, name: string): boolean =>
  formula !== undefined && new RegExp(`(^|[^\\w.])${name}($|[^\\w])`).test(formula)

/** The reader of the config that would read a password answer, if any. */
const readerOf = (form: CheckedForm, name: string): string | undefined => {
  const fields = form.fields ?? []
  if (form.quiz?.questions.some((question) => question.name === name) === true) return 'the quiz'
  if (fields.some((field) => testsAnswer(field.visibleWhen, name))) return 'a visibleWhen condition'
  if (fields.some((field) => testsAnswer(field.requiredWhen, name)))
    return 'a requiredWhen condition'
  if (fields.some((field) => testsAnswer(field.enabledWhen, name)))
    return 'an enabledWhen condition'
  if (testsAnswer(form.endings, name)) return "an ending's when"
  return fields.some((field) => field.kind === 'calculation' && calculates(field.formula, name))
    ? 'a calculation'
    : undefined
}

/** Where the hash is kept: a single-line text column declared `writeOnly: true` of the form's table. */
const placementRefusal = (
  form: CheckedForm,
  question: PasswordQuestion,
  tables: readonly CheckedTable[]
): string | undefined => {
  const where = `Form '${form.name}': password question '${question.name}'`
  const tableName = form.submitTo.table
  if (tableName === undefined) {
    return `${where} needs submitTo.table; a password is kept only as a hash in a write-only column`
  }
  const table = tables.find((candidate) => candidate.name === tableName)
  const column = table?.fields?.find((candidate) => candidate.name === question.column)
  return column?.type === 'single-line-text' && column.writeOnly === true
    ? undefined
    : `${where} writes column '${question.column}', which must be a single-line text column declared writeOnly: true`
}

/** Where the form would print the answer with `{{name}}`, as its refusal names the place. */
const recallPlaceOf = (form: CheckedForm, name: string): string | undefined => {
  const fields = form.fields ?? []
  const steps = (form.steps ?? []) as readonly {
    readonly title?: unknown
    readonly description?: unknown
  }[]
  const places: readonly (readonly [string, readonly unknown[]])[] = [
    ['a label', fields.map((field) => field.label)],
    ['a help text', fields.map((field) => field.helpText)],
    ["a step's title", steps.map((step) => step.title)],
    ["a step's description", steps.map((step) => step.description)],
    ['a message', [form.onSuccess]],
    ['an ending', [form.endings]],
  ]
  return places.find(([, parts]) => parts.some((part) => recalls(part, name)))?.[0]
}

/** Whether anything but the respondent fills the answer: a prefill, a prefetch, a default value. */
const isFilledBeforehand = (form: CheckedForm, name: string): boolean =>
  form.prefill?.[name] !== undefined ||
  (form.fields ?? []).some((field) => field.name === name && field.defaultValue !== undefined) ||
  JSON.stringify(form.prefetch ?? {}).includes(`"${name}"`)

/** Nothing of the form reads the answer: no prefill, no recall, no summary, no condition, no grade. */
const readingRefusal = (form: CheckedForm, name: string): string | undefined => {
  const where = `Form '${form.name}': password question '${name}'`
  if (isFilledBeforehand(form, name)) {
    return `${where} cannot be prefilled or given a default value; a password is typed by the respondent`
  }
  const place = recallPlaceOf(form, name)
  if (place !== undefined) {
    return `${where} cannot be recalled in ${place}; a password is never read back`
  }
  if (form.results?.questions?.some((entry) => entry.name === name) === true) {
    return `${where} cannot be listed in a results summary; a password is never read back`
  }
  const reader = readerOf(form, name)
  return reader === undefined
    ? undefined
    : `${where} cannot be read by ${reader}; a password is never read back`
}

/** An automation revealing the column a password question writes: even its hash is never read back. */
const revealRefusal = (
  form: CheckedForm,
  question: PasswordQuestion,
  automations: readonly CheckedAutomation[]
): string | undefined => {
  const entry = `${form.submitTo.table ?? ''}.${question.column}`
  const revealing = automations.find((automation) =>
    (automation.triggers ?? []).some((trigger) => revealedBy(trigger).includes(entry))
  )
  return revealing === undefined
    ? undefined
    : `Form '${form.name}': password question '${question.name}' writes column '${question.column}', which automation '${revealing.name}' names in revealWriteOnly; a password is never read back`
}

/** The refusal one password question of `form` gives, if any. */
const questionRefusal = (
  form: CheckedForm,
  question: PasswordQuestion,
  context: {
    readonly tables: readonly CheckedTable[]
    readonly automations: readonly CheckedAutomation[]
  }
): string | undefined =>
  placementRefusal(form, question, context.tables) ??
  readingRefusal(form, question.name) ??
  revealRefusal(form, question, context.automations)

/** A colour question a quiz grades. */
const colourQuizRefusal = (form: CheckedForm): string | undefined => {
  const graded = new Set((form.quiz?.questions ?? []).map((question) => question.name))
  const colour = (form.fields ?? []).find(
    (field) =>
      field.kind === 'standalone' && field.inputType === 'color' && graded.has(field.name ?? '')
  )
  return colour === undefined
    ? undefined
    : `Form '${form.name}': colour question '${colour.name ?? ''}' cannot be graded by the quiz; a quiz grades a choice, a short text or a number`
}

/** The first refusal of the forms' password and colour questions, in form order. */
export const validateFormPasswords = (
  forms: readonly CheckedForm[],
  tables: readonly CheckedTable[],
  automations: readonly CheckedAutomation[] = []
): string | undefined =>
  forms
    .map(
      (form) =>
        passwordQuestionsOf({ fields: form.fields ?? [], submitTo: form.submitTo })
          .map((question) => questionRefusal(form, question, { tables, automations }))
          .find((refusal) => refusal !== undefined) ?? colourQuizRefusal(form)
    )
    .find((refusal) => refusal !== undefined)
