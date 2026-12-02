/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { quizTokensOf } from './forms/form-quiz-service'
import { resolveTranslationPattern } from './languages/translation-resolver'
import type { App } from '@/domain/models/app'

/**
 * What a form's success messages may print of a quiz, checked when the config
 * is read with the app's languages, each refusal naming the form and the
 * token:
 *
 * - beside `quiz.release.when: review`, no success or ending message prints
 *   `{{$score}}`, `{{$maxScore}}` or `{{$outcome}}`, and no ending tests
 *   `$score` or `$outcome`: either would tell the score, or its band, before
 *   the review;
 * - beside `editAfterSubmit`, the same: a grade shown before the edit window
 *   opens is a grade she could correct her answers towards;
 * - on a form without `quiz`, no message prints a quiz token, whether written
 *   as is or reached through a `$t:` translation key, read in every language
 *   the app declares (the literal text is refused already by the endings
 *   rule, which reads no language).
 */

type Languages = App['languages']

interface TokenForm {
  readonly name: string
  readonly onSuccess?: unknown
  readonly endings?: ReadonlyArray<{ readonly when: unknown; readonly onSuccess: unknown }>
  readonly quiz?: { readonly release?: { readonly when: string } | undefined } | undefined
  readonly editAfterSubmit?: unknown
}

/** Every text an `onSuccess` holds, at any depth. */
const textsOf = (value: unknown): readonly string[] => {
  if (typeof value === 'string') return [value]
  if (typeof value !== 'object' || value === null) return []
  return (Array.isArray(value) ? value : Object.values(value)).flatMap(textsOf)
}

/** A text as written, and as each declared language reads it. */
const readingsOf = (text: string, languages: Languages): readonly string[] => [
  text,
  ...(languages?.supported ?? []).map(({ code }) =>
    resolveTranslationPattern(text, code, languages)
  ),
]

/** The first quiz token a form's success messages print, with the text printing it. */
const printedToken = (
  form: TokenForm,
  languages: Languages
): { readonly token: string; readonly text: string } | undefined =>
  textsOf([form.onSuccess, ...(form.endings ?? []).map((ending) => ending.onSuccess)])
    .flatMap((text) =>
      readingsOf(text, languages).flatMap((reading) =>
        quizTokensOf(reading).map((token) => ({ token, text }))
      )
    )
    .at(0)

/** Every name a condition tree tests, under `and` / `or` at any depth. */
const testedNames = (condition: unknown): readonly string[] => {
  if (typeof condition !== 'object' || condition === null) return []
  if (Array.isArray(condition)) return condition.flatMap(testedNames)
  const node = condition as Readonly<Record<string, unknown>>
  const own = typeof node['field'] === 'string' ? [node['field']] : []
  return [...own, ...testedNames(node['and']), ...testedNames(node['or'])]
}

/** The first ending testing `$score` or `$outcome`, with its position (from 1). */
const endingTestingGrade = (
  form: TokenForm
): { readonly tested: string; readonly position: number } | undefined =>
  (form.endings ?? [])
    .flatMap((ending, index) => {
      const tested = testedNames(ending.when).find(
        (name) => name === '$score' || name === '$outcome'
      )
      return tested === undefined ? [] : [{ tested, position: index + 1 }]
    })
    .at(0)

/** What shows a quiz's grade before its edit link could change the answers it was given for. */
const editLinkRefusal = (form: TokenForm, languages: Languages): string | undefined =>
  printedToken(form, languages) === undefined && endingTestingGrade(form) === undefined
    ? undefined
    : `Form "${form.name}" offers \`editAfterSubmit\`, so its success and ending messages cannot print \`{{$score}}\`, \`{{$maxScore}}\` or \`{{$outcome}}\`, and its endings cannot test \`$score\` or \`$outcome\`. Remove them, or remove \`editAfterSubmit\`.`

/** What tells a quiz released after review its score before the review. */
const reviewRefusal = (form: TokenForm, languages: Languages): string | undefined => {
  const printed = printedToken(form, languages)
  const until = 'which would tell the score before the review (quiz.release.when is review)'
  if (printed !== undefined) {
    return `Form "${form.name}": a success message prints {{${printed.token}}}, ${until}; print it on the result page instead`
  }
  const ending = endingTestingGrade(form)
  return ending === undefined
    ? undefined
    : `Form "${form.name}": ending ${String(ending.position)} tests ${ending.tested}, ${until}; test an answer of the form instead`
}

const formRefusal = (form: TokenForm, languages: Languages): string | undefined => {
  if (form.quiz?.release?.when === 'review') return reviewRefusal(form, languages)
  if (form.quiz !== undefined) {
    return form.editAfterSubmit === undefined ? undefined : editLinkRefusal(form, languages)
  }
  const printed = printedToken(form, languages)
  return printed === undefined
    ? undefined
    : `Form "${form.name}": a success message prints {{${printed.token}}} through "${printed.text}", which only a form with a quiz has; remove the token from the message and its translations`
}

/** Every refusal of a quiz token printed or tested where it may not be, one per form at most. */
export const validateFormQuizTokens = (app: {
  readonly forms?: readonly TokenForm[] | undefined
  readonly languages?: Languages
}): readonly string[] =>
  (app.forms ?? []).flatMap((form) => {
    const refusal = formRefusal(form, app.languages)
    return refusal === undefined ? [] : [refusal]
  })
