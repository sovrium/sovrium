/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Where a saved draft reopens (`saveAndResume`): the step of a multi-step form,
 * or the question of a one-question form, the respondent saved it on.
 *
 * The draft's ledger row keeps it beside the answers under one reserved key,
 * which names no field: a draft's answers are only ever field names
 * (`draftableAnswers`), so the two cannot collide. A step the form does not
 * declare is never kept, and a kept step the form no longer declares reopens
 * the form at its start.
 */

/** The key a draft's ledger data keeps its step under. */
export const RESUME_STEP_KEY = '_resumeStep'

/** The shape this service reads of a form. */
interface ResumeStepForm {
  readonly layout?: string
  readonly steps?: readonly { readonly id: string }[]
  readonly fields: readonly unknown[]
}

/**
 * The step a request names, when the form has one by that name: a declared
 * step id of a multi-step form, or the index of a question (`"0"`, `"1"` …) of
 * a one-question form. Anything else, and any other layout, keeps no step.
 */
export const validResumeStep = (form: ResumeStepForm, step: unknown): string | undefined => {
  if (typeof step !== 'string' || step === '') return undefined
  if (form.layout === 'multi-step') {
    return (form.steps ?? []).some((declared) => declared.id === step) ? step : undefined
  }
  if (form.layout === 'one-question') {
    return /^\d{1,4}$/.test(step) && Number(step) < form.fields.length ? step : undefined
  }
  return undefined
}

/** A draft's data with its step beside the answers, when there is one. */
export const withResumeStep = (
  answers: Readonly<Record<string, unknown>>,
  step: string | undefined
): Readonly<Record<string, unknown>> =>
  step === undefined ? answers : { ...answers, [RESUME_STEP_KEY]: step }

/** A draft's data split back into its answers and the step it was saved on. */
export const splitResumeStep = (
  data: Readonly<Record<string, unknown>>
): { readonly answers: Readonly<Record<string, unknown>>; readonly step?: string } => {
  const { [RESUME_STEP_KEY]: step, ...answers } = data
  return typeof step === 'string' ? { answers, step } : { answers }
}
