/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Refuse a form setting that another on the same form would defeat, naming the
 * form and both keys:
 *
 *  - `availability.timeLimit` beside `saveAndResume.enabled` (a saved draft
 *    would stop the clock) or beside `editAfterSubmit` (an edit would give the
 *    time back);
 *  - `review.enabled` on a form whose layout is not `multi-step`;
 *  - `emailQuestion.enabled` on a form whose first question one click does
 *    not answer (`emailQuestionOf`), naming the field;
 *  - `display.progress` on a form that is neither `multi-step` nor
 *    `one-question` (nothing to count), and `display.timeToComplete` beside
 *    `availability.timeLimit` (two durations would compete);
 *  - a `reset` success, or a success page's `reset` action (on `onSuccess` or
 *    an ending), beside `availability.oneResponsePer`, since the second answer
 *    it invites would be refused.
 */

import { emailQuestionOf, type EmailQuestionColumn } from './form-email-question-service'

interface SettingsFormShape {
  readonly name: string
  readonly layout?: string
  readonly submitTo?: { readonly table?: string }
  readonly steps?: ReadonlyArray<{ readonly id: string; readonly fields: ReadonlyArray<string> }>
  readonly fields?: ReadonlyArray<unknown>
  readonly emailQuestion?: { readonly enabled?: boolean }
  readonly review?: { readonly enabled?: boolean }
  readonly availability?: { readonly timeLimit?: string; readonly oneResponsePer?: string }
  readonly saveAndResume?: { readonly enabled?: boolean }
  readonly editAfterSubmit?: unknown
  readonly display?: { readonly progress?: unknown; readonly timeToComplete?: string }
  readonly onSuccess?: SuccessShape
  readonly endings?: ReadonlyArray<{ readonly onSuccess?: SuccessShape }>
}

/** The part of a success the reset rule reads: its type, and a success page's actions. */
interface SuccessShape {
  readonly type?: string
  readonly actions?: ReadonlyArray<{ readonly action?: string }>
}

/** The refusal of a progress line with nothing to count, or of two competing durations, if any. */
const displayConflict = (form: SettingsFormShape): string | undefined => {
  if (
    form.display?.progress !== undefined &&
    form.layout !== 'multi-step' &&
    form.layout !== 'one-question'
  ) {
    return `Form "${form.name}": display.progress needs layout multi-step or one-question; a single-page form has nothing to count`
  }
  return form.display?.timeToComplete !== undefined && form.availability?.timeLimit !== undefined
    ? `Form "${form.name}": display.timeToComplete cannot sit beside availability.timeLimit; the time limit's sentence already says how long the respondent has`
    : undefined
}

/** Whether a success offers to send another answer: a `reset`, or a success page's `reset` action. */
const invitesAnotherAnswer = (success: SuccessShape | undefined): boolean =>
  success?.type === 'reset' || (success?.actions ?? []).some((entry) => entry.action === 'reset')

/** The refusal of a way to answer again on a form that takes one answer per respondent, if any. */
const resetConflict = (form: SettingsFormShape): string | undefined =>
  form.availability?.oneResponsePer !== undefined &&
  [form.onSuccess, ...(form.endings ?? []).map((ending) => ending.onSuccess)].some(
    invitesAnotherAnswer
  )
    ? `Form "${form.name}": a reset success or reset action cannot sit beside availability.oneResponsePer; the second answer it invites would be refused`
    : undefined

/** The refusal of a review page on a form that does not move step by step, if any. */
const reviewConflict = (form: SettingsFormShape): string | undefined =>
  form.review?.enabled === true && form.layout !== 'multi-step'
    ? `Form "${form.name}": review needs layout multi-step; a single-page form shows every answer already, and a one-question form ends on its summary`
    : undefined

/** The first refusal a time limit meets on this form, if any. */
const timeLimitConflict = (form: SettingsFormShape): string | undefined => {
  if (form.availability?.timeLimit === undefined) return undefined
  if (form.saveAndResume?.enabled === true) {
    return `Form "${form.name}": availability.timeLimit cannot sit beside saveAndResume.enabled; a saved draft would stop the clock`
  }
  if (form.editAfterSubmit !== undefined) {
    return `Form "${form.name}": availability.timeLimit cannot sit beside editAfterSubmit; an edit would give the respondent the time back`
  }
  return undefined
}

/** The first settings conflict among `forms`, or `undefined` when there is none. */
/** The table shapes the email-question rule reads. */
interface SettingsTableShape {
  readonly name: string
  readonly fields?: ReadonlyArray<{ readonly name: string; readonly type?: string }>
}

/** The refusal of an email question its first question cannot carry, if any. */
const emailQuestionConflict = (
  form: SettingsFormShape,
  tables: ReadonlyArray<SettingsTableShape>
): string | undefined => {
  if (form.emailQuestion?.enabled !== true) return undefined
  const columns = (tables.find((table) => table.name === form.submitTo?.table)?.fields ??
    []) as ReadonlyArray<EmailQuestionColumn>
  const question = emailQuestionOf({ ...form, fields: form.fields ?? [] }, columns)
  return 'refusal' in question
    ? `Form "${form.name}": emailQuestion.enabled needs a first question one click answers, and ${question.refusal}`
    : undefined
}

export const validateFormSettings = (
  forms: ReadonlyArray<SettingsFormShape>,
  tables: ReadonlyArray<SettingsTableShape> = []
): string | undefined =>
  forms.reduce<string | undefined>(
    (found, form) =>
      found ??
      timeLimitConflict(form) ??
      reviewConflict(form) ??
      displayConflict(form) ??
      resetConflict(form) ??
      emailQuestionConflict(form, tables),
    undefined
  )
