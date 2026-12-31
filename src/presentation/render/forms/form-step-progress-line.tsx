/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { fillProgressWords, percentPassed } from './form-step-progress'
import type { StepNavLabels } from './form-step-nav-labels'

/**
 * A multi-step form's progress line, a `role=status` the runtime rewrites once
 * per step change (never on a keystroke): « Step 2 of 4 », or « 25% done » for
 * a form counting in percent. Its template rides on the line, so the runtime
 * writes it in the page language. With `display.progress.bar`, a bar under it,
 * at least four pixels high and never focused, valued at the percentage and
 * read as the line's words.
 *
 * @cssPart form:progress
 */
export function FormStepProgress({
  current = 1,
  totalVisible,
  labels,
}: {
  readonly current?: number
  readonly totalVisible: number
  readonly labels: StepNavLabels
}) {
  const words = fillProgressWords(labels.stepOf, current, totalVisible)
  const percent = percentPassed(current, totalVisible)
  return (
    <>
      <div
        className="form-progress"
        data-form-progress="true"
        data-step-of={labels.stepOf}
        role="status"
        aria-label={labels.stepProgress}
      >
        {words}
      </div>
      {labels.bar === true && (
        <div
          className="form-progress-bar bg-muted h-1 w-full overflow-hidden rounded-full"
          data-form-step-bar=""
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
          aria-valuetext={words}
          aria-label={labels.stepProgress}
        >
          <div
            className="bg-primary h-full"
            data-form-progress-fill=""
            style={{ width: `${percent}%` }}
          />
        </div>
      )}
    </>
  )
}
