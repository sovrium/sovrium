/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { FormDuration } from './form-duration'
import { formatTimeLeft, type FormTimeLimitView } from './form-time-limit-view'

/**
 * Under a timed form's title: how long the respondent has (read with or
 * without JavaScript), a countdown named "Time left" the form's script reveals
 * and runs, and the status line it announces five minutes and one minute
 * left in, and what it did when time ran out. The countdown never takes the
 * focus. The signed start rides on the block (`data-form-started`); where the
 * page could not sign one (a page placing the form), the script asks the
 * server for it.
 *
 * An untimed form declaring `display.timeToComplete` draws its estimate here
 * instead, under the title.
 *
 * @cssPart form:time-limit
 */
export function FormTimeLimit({
  view,
  duration,
}: {
  readonly view: FormTimeLimitView | undefined
  /** An untimed form's estimate of how long it takes (the two never sit together). */
  readonly duration?: string | undefined
}) {
  if (view === undefined) return <FormDuration sentence={duration} />
  const remaining = view.clock?.remainingMs ?? view.limitMs
  return (
    <div
      className="form-time-limit flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm"
      data-form-time-limit={String(view.limitMs)}
      {...(view.clock === undefined
        ? {}
        : {
            'data-form-started': view.clock.started,
            'data-form-remaining': String(view.clock.remainingMs),
          })}
      data-five-left={view.fiveLeft}
      data-one-left={view.oneLeft}
      data-up-sent={view.upSent}
    >
      <p className="text-muted-foreground">{view.sentence}</p>
      <p
        role="timer"
        aria-label={view.timerLabel}
        className="font-medium tabular-nums"
        data-form-timer=""
        hidden
      >
        {formatTimeLeft(remaining)}
      </p>
      <p
        role="status"
        className="basis-full font-medium"
        data-form-timer-status=""
      />
    </div>
  )
}
