/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The answers of a form's password questions (`inputType: password`), which
 * are never read back. The form's table keeps a one-way hash of the answer in
 * the write-only column the question writes; every other place an answer goes
 * (the submission ledger, the form's automations, the exports, the answer
 * copy) holds {@link PASSWORD_MARK} in its place, and a draft keeps nothing.
 *
 * A question is posted under its name and stored under the column it writes,
 * `submitTo.mapping`'s target or its own name; both keys are read, so the
 * answer is masked whichever stage of the submission holds it.
 */

/** The longest password answer a form takes, in characters: a longer one is refused before any hash. */
export const PASSWORD_MAX_LENGTH = 128

/** The password questions, by the name they are posted under, whose answer is longer than {@link PASSWORD_MAX_LENGTH}. */
export const overlongPasswordsOf = (
  form: PasswordForm,
  values: Readonly<Record<string, unknown>>
): readonly string[] =>
  passwordQuestionsOf(form)
    .map(({ name }) => name)
    .filter((name) => {
      const answer = values[name]
      return typeof answer === 'string' && [...answer].length > PASSWORD_MAX_LENGTH
    })

/** What stands in an answer's place wherever a password answer would be read. */
export const PASSWORD_MARK = '***'

/** The parts of a form field this reading needs. */
export interface PasswordField {
  readonly kind: string
  readonly name?: string | undefined
  readonly inputType?: string | undefined
}

/** A form as this reading needs it. */
export interface PasswordForm {
  readonly fields: readonly PasswordField[]
  readonly submitTo: { readonly mapping?: Readonly<Record<string, string>> | undefined }
}

/** One password question: the name it is posted under and the column it writes. */
export interface PasswordQuestion {
  readonly name: string
  readonly column: string
}

/** The password questions of a form, in its order. */
export const passwordQuestionsOf = (form: PasswordForm): readonly PasswordQuestion[] =>
  form.fields.flatMap((field) =>
    field.kind === 'standalone' && field.inputType === 'password' && field.name !== undefined
      ? [{ name: field.name, column: form.submitTo.mapping?.[field.name] ?? field.name }]
      : []
  )

/** Every key a password answer may sit under: each question's name and its column. */
export const passwordAnswerKeysOf = (form: PasswordForm): ReadonlySet<string> =>
  new Set(passwordQuestionsOf(form).flatMap(({ name, column }) => [name, column]))

/** Whether a password answer was given: a non-empty text. */
export const isPasswordAnswered = (value: unknown): value is string =>
  typeof value === 'string' && value !== ''

/**
 * The answers with each password answer replaced by {@link PASSWORD_MARK},
 * and an unanswered one left out: what everything but the form's own row reads.
 */
export const withPasswordsMasked = (
  form: PasswordForm,
  values: Readonly<Record<string, unknown>>
): Readonly<Record<string, unknown>> => {
  const keys = passwordAnswerKeysOf(form)
  if (keys.size === 0) return values
  return Object.fromEntries(
    Object.entries(values).flatMap(([key, value]) => {
      if (!keys.has(key)) return [[key, value] as const]
      return isPasswordAnswered(value) ? [[key, PASSWORD_MARK] as const] : []
    })
  )
}

/** The answers without any password answer: what a draft keeps. */
export const withoutPasswordAnswers = (
  form: PasswordForm,
  values: Readonly<Record<string, unknown>>
): Readonly<Record<string, unknown>> => {
  const keys = passwordAnswerKeysOf(form)
  if (keys.size === 0) return values
  return Object.fromEntries(Object.entries(values).filter(([key]) => !keys.has(key)))
}

/** The {@link PASSWORD_MARK}s `values` holds under a password question's key. */
export const passwordMarksOf = (
  form: PasswordForm,
  values: Readonly<Record<string, unknown>>
): Readonly<Record<string, string>> =>
  Object.fromEntries(
    [...passwordAnswerKeysOf(form)].flatMap((key) =>
      values[key] === PASSWORD_MARK ? [[key, PASSWORD_MARK] as const] : []
    )
  )
