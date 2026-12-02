/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The two screens of a one-question form drawn around its questions: the
 * progress bar above the form, and the summary the last answer leads to.
 */

import {
  buttonSlotAttributes,
  computeButtonDefaultClasses,
} from '@/presentation/design/button-default-classes'
import { AnswerCopyBox } from './form-answer-copy-box'
import { fillProgressWords } from './form-step-progress'
import type { ResolvedFormField } from './form-resolved-field'

/** The words of the one-question chrome in the page language. */
export interface OneQuestionLabels {
  readonly previous: string
  /** The progress bar's name. */
  readonly progress: string
  /** `Question {current} of {total}`, filled here for the first screen and by the runtime after. */
  readonly questionOf: string
  /** The words of the box asking for a copy of the answers (`answerCopy`), drawn on the summary. */
  readonly answerCopy?: string
}

/** `Question {current} of {total}` (or `{percent}% done`) with its figures. */
const questionOf = fillProgressWords

/**
 * A visible track, four pixels tall, its fill the share of questions passed;
 * named in the page language and valued in words (`Question 2 of 4`).
 */
export function FormProgressBar({
  totalQuestions,
  current,
  labels,
}: {
  readonly totalQuestions: number
  readonly current: number
  readonly labels: OneQuestionLabels
}) {
  const start = Math.round(((current - 1) / Math.max(totalQuestions, 1)) * 100)
  return (
    <div
      className="form-progress-bar bg-muted h-1 w-full overflow-hidden rounded-full"
      data-form-progress-bar="true"
      data-question-of={labels.questionOf}
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={start}
      aria-valuetext={questionOf(labels.questionOf, current, totalQuestions)}
      aria-label={labels.progress}
    >
      <div
        className="bg-primary h-full"
        data-form-progress-fill=""
        style={{ width: `${start}%` }}
      />
    </div>
  )
}

export function FormSummaryScreen({
  resolvedFields,
  heading,
  answerCopy,
  submitLabel = 'Submit',
}: {
  readonly resolvedFields: ReadonlyArray<ResolvedFormField>
  readonly heading: string
  readonly answerCopy?: string | undefined
  /** The send button's words: `display.submitLabel`, else the default in the page language. */
  readonly submitLabel?: string | undefined
}) {
  return (
    <section
      className="form-summary"
      data-form-summary="true"
      hidden={true}
      aria-label={heading}
    >
      <h2>{heading}</h2>
      <dl>
        {resolvedFields.map((field) => (
          <div
            key={field.name}
            className="form-summary-row"
          >
            {/* Written in when the summary shows, so the hidden summary does not repeat
                every question's label while the questions are on screen. */}
            <dt data-summary-label={field.label} />
            <dd data-summary-for={field.name} />
          </div>
        ))}
      </dl>
      <AnswerCopyBox label={answerCopy} />
      <button
        type="submit"
        data-form-send=""
        data-component-type="button"
        className="form-summary-submit"
      >
        {submitLabel}
      </button>
    </section>
  )
}

/**
 * Previous: the design's outlined button, beside the filled OK. Drawn
 * `disabled` while the page opens on its first question shown, where it can do
 * nothing, so it is announced unavailable and Tab skips it; the runtime turns
 * it on and off as the respondent moves.
 */
export function PreviousButton({
  label,
  disabled,
}: {
  readonly label: string
  readonly disabled: boolean
}) {
  return (
    <button
      {...buttonSlotAttributes()}
      type="button"
      data-component-type="button"
      className={`form-previous ${computeButtonDefaultClasses({ variant: 'outline' })}`}
      data-form-previous="true"
      disabled={disabled}
    >
      {label}
    </button>
  )
}
