/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { buildConditionValueMap } from '@/domain/models/app/forms/form-field-helpers'
import { stepPathOf } from '@/domain/models/app/forms/multi-step-flow'
import type { Form } from '@/domain/models/app/forms'

/** Where a step stands on the path the answers so far take: the progress line's two figures. */
export interface StepProgress {
  readonly position: number
  readonly total: number
}

/**
 * The progress of a served step, counted on the respondent's path; none when
 * it is off the path. `clocks` are the form's time questions (`formTimeQuestions`).
 */
export const stepProgressOf = (
  form: Readonly<Form>,
  stepId: string,
  answers: Readonly<Record<string, unknown>>,
  clocks: ReadonlyArray<string>
): StepProgress | undefined => {
  const path = stepPathOf(form, buildConditionValueMap(form, answers, clocks))
  const at = path.indexOf(stepId)
  return at < 0 ? undefined : { position: at + 1, total: path.length }
}

/**
 * Whether no step follows `stepId` on the path the answers so far take: the
 * step then offers the send button instead of Next. A step off that path is
 * judged by the declared order.
 */
export const stepEndsPathOf = (
  form: Readonly<Form>,
  stepId: string,
  answers: Readonly<Record<string, unknown>>,
  clocks: ReadonlyArray<string>
): boolean => {
  const progress = stepProgressOf(form, stepId, answers, clocks)
  if (progress !== undefined) return progress.position === progress.total
  return (form.steps ?? []).at(-1)?.id === stepId
}

/**
 * The share of the path passed before the step (or question) at `current`, out
 * of `total`, rounded down: 0 on the first, never above 100.
 */
export const percentPassed = (current: number, total: number): number =>
  Math.min(100, Math.max(0, Math.floor(((current - 1) * 100) / Math.max(total, 1))))

/**
 * {@link percentPassed} as the form runtime's script source, the one formula a
 * step's progress line is redrawn with in the browser (`writeProgress`). A
 * unit test runs both over one table of cases, so the line served and the
 * line redrawn never disagree.
 */
export const PERCENT_PASSED_SCRIPT = `
  function percentPassed(current, total) {
    return Math.min(100, Math.max(0, Math.floor(((current - 1) * 100) / Math.max(total, 1))))
  }
`

/**
 * A progress line's words filled in: `{current}` and `{total}` for a count,
 * `{percent}` for the share passed. The runtime fills the same three.
 */
export const fillProgressWords = (template: string, current: number, total: number): string =>
  template
    .split('{current}')
    .join(String(current))
    .split('{total}')
    .join(String(total))
    .split('{percent}')
    .join(String(percentPassed(current, total)))
