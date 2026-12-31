/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { computeFormCheckboxClasses } from '@/presentation/design/forms-default-classes'

/** The name the box posts under: never an answer, read and taken out before the answers are. */
export const ANSWER_COPY_FIELD = '_answerCopy'

/**
 * « Email me a copy of my answers », an unticked box beside the submit of a
 * form declaring `answerCopy` (on the last step of a multi-step form, on a
 * one-question form's summary). Its label is its target, at least 24 px high.
 * Drawn only with its words; a form without the key draws nothing.
 */
export function AnswerCopyBox({ label }: { readonly label: string | undefined }) {
  if (label === undefined) return undefined
  return (
    <label
      className="flex items-center gap-2 py-1 text-sm"
      data-answer-copy=""
    >
      <input
        type="checkbox"
        name={ANSWER_COPY_FIELD}
        value="true"
        className={computeFormCheckboxClasses()}
      />
      {label}
    </label>
  )
}
