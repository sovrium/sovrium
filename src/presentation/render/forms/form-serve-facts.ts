/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { resolveInterpreterString } from '@/domain/models/app/languages/translation-resolver'
import type { FormPrefillContext } from './form-prefill-resolver'
import type { PrefillValue } from './form-resolved-field'
import type { FormClockStamp } from './form-time-limit-view'
import type { Form } from '@/domain/models/app/forms'
import type { FirstAnswer } from '@/domain/models/app/forms/form-email-question-service'
import type { Languages } from '@/domain/models/app/languages'

/**
 * Facts of one serve of a form's page that the config cannot state: a timed
 * form's signed start, and the answer a link from an email gave the first
 * question (`?first-answer=`, checked against what that question offers).
 */
export interface FormServeFacts {
  readonly clock?: FormClockStamp | undefined
  readonly firstAnswer?: FirstAnswer | undefined
  /** The page is served for a frame (`?embed=true`): no banner, no tracker. */
  readonly framed?: boolean | undefined
  /** The serve carries a key to someone's answers (an edit or resume link): no tracker. */
  readonly carriesToken?: boolean | undefined
  /** Served to a reader with a session: the page carries her way back and Sign out. */
  readonly signedIn?: boolean | undefined
  /** The page opens on its welcome, which says how long the form takes: the body does not repeat it. */
  readonly underWelcome?: boolean | undefined
}

/** This serve's facts, as the page's body reads them. */
export const serveFactsOf = (prefillCtx: FormPrefillContext | undefined): FormServeFacts => ({
  clock: prefillCtx?.clock,
  firstAnswer: prefillCtx?.firstAnswer,
  framed: prefillCtx?.framed,
  carriesToken: prefillCtx?.carriesToken,
  signedIn: prefillCtx?.signedIn,
})

/** Standalone prefill as editable initial values; an empty map is no prefill. */
export const editablePrefill = (prefill: Readonly<Record<string, PrefillValue>> | undefined) =>
  prefill && Object.keys(prefill).length > 0 ? { prefill, lockPrefill: false } : undefined

/** The starting values with the email's first answer selected. */
export const withFirstAnswer = (
  starting: Readonly<Record<string, PrefillValue>> | undefined,
  firstAnswer: FirstAnswer | undefined
): Readonly<Record<string, PrefillValue>> | undefined =>
  firstAnswer === undefined ? starting : { ...starting, [firstAnswer.field]: firstAnswer.value }

/** The question a form shows one at a time, or as one of its steps, counted. */
const questionCount = (form: Readonly<Form>): number =>
  form.fields.filter((field) => {
    const { kind, hidden } = field as { readonly kind?: string; readonly hidden?: boolean }
    return (kind === 'table-field' || kind === 'standalone') && hidden !== true
  }).length

/** A multi-step form opened past the step holding the first answer, the answer carried. */
const nextStepAfter = (
  form: Readonly<Form>,
  firstAnswer: FirstAnswer
): {
  readonly resumeStep?: string
  readonly carried?: { readonly name: string; readonly value: string }
} => {
  const holding = (form.steps ?? []).findIndex((step) => step.fields.includes(firstAnswer.field))
  const next = form.steps?.[holding + 1]
  return next === undefined
    ? {}
    : { resumeStep: next.id, carried: { name: firstAnswer.field, value: firstAnswer.value } }
}

/**
 * What an email's first answer changes on the form's body: a multi-step form
 * opens on the step after the one holding the question, the answer carried in
 * a hidden input; a one-question form opens on its second question; a form of
 * one question (a poll) keeps its single screen, its button sending the answer.
 */
export const firstAnswerBody = (
  form: Readonly<Form>,
  firstAnswer: FirstAnswer | undefined,
  words: { readonly lang: string; readonly languages: Languages | undefined }
): {
  readonly resumeStep?: string
  readonly carried?: { readonly name: string; readonly value: string }
  readonly submitLabel?: string
} => {
  if (firstAnswer === undefined) return {}
  if (form.layout === 'multi-step') return nextStepAfter(form, firstAnswer)
  if (form.layout === 'one-question') return questionCount(form) > 1 ? { resumeStep: '1' } : {}
  return questionCount(form) === 1 && form.display?.submitLabel === undefined
    ? { submitLabel: resolveInterpreterString('form.sendMyAnswer', words.lang, words.languages) }
    : {}
}

/** The status a form opened from an email's answer link carries, in the page language. */
export const firstAnswerNotice = (
  form: Readonly<Form>,
  firstAnswer: FirstAnswer | undefined,
  words: { readonly lang: string; readonly languages: Languages | undefined }
): string | undefined => {
  if (firstAnswer === undefined) return undefined
  const single = form.layout !== 'multi-step' && form.layout !== 'one-question'
  if (single) {
    return questionCount(form) === 1
      ? resolveInterpreterString('form.firstAnswerCheck', words.lang, words.languages)
      : undefined
  }
  return resolveInterpreterString('form.firstAnswerKept', words.lang, words.languages)
    .split('{answer}')
    .join(firstAnswer.label)
}
