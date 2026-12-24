/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { loopOverItems } from './loop'
import { authoredActionProps, resolveOwnProp } from './run-context-resolution'
import { actionAttributes } from './shared'
import type { ActionHandler, ActionOutcome } from './shared'

/**
 * `loop/repeat` handler — run the body a set number of times.
 *
 * It is `loop/each` over the repetition numbers: `{{loop.item}}` reads the
 * repetition from 1 and `{{loop.index}}` its position from 0, so a body written
 * for one operator reads the same names under the other, and a pause, a stop
 * or a failure inside a repetition ends it exactly as it ends an item.
 *
 * `times` is a whole number from 0 to 10000, or a template rendering to one
 * (a number, or text holding only its digits). Anything else fails the step
 * BEFORE any repetition runs, naming the step and the value it rendered to:
 * a fraction or a negative count is a defect upstream, never rounded. Zero
 * runs nothing. The output adds `count`, the repetitions that ran.
 *
 * A `times` written as a template is also held to `maxTimes` (default 100):
 * a count a webhook sends is chosen by whoever calls it, so a rendered count
 * above the bound fails the step before any repetition runs, naming the step,
 * the value, `maxTimes` and the bound. A written count is its own bound.
 */

/** The most repetitions one `loop/repeat` runs (the schema holds a literal count to it). */
const MAX_REPEAT_TIMES = 10_000

/** The count `rendered` stands for, or `undefined` when it is not a whole number in range. */
const repetitionsOf = (rendered: unknown): number | undefined => {
  const value =
    typeof rendered === 'string' && /^\s*\d+\s*$/.test(rendered) ? Number(rendered) : rendered
  return typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= 0 &&
    value <= MAX_REPEAT_TIMES
    ? value
    : undefined
}

/** The bound of a templated `times` when the step declares no `maxTimes`. */
const DEFAULT_MAX_TIMES = 100

/** The bound a templated `times` is held to: the step's `maxTimes`, else 100. */
const maxTimesOf = (props: Readonly<Record<string, unknown>>): number => {
  const raw = props['maxTimes']
  return typeof raw === 'number' && Number.isInteger(raw) && raw > 0 ? raw : DEFAULT_MAX_TIMES
}

/** Why a templated count above its bound fails the step, or `undefined` when it is within it. */
const aboveMaxTimes = (
  name: string,
  props: Readonly<Record<string, unknown>>,
  times: number
): string | undefined => {
  if (typeof props['times'] !== 'string') return undefined
  const bound = maxTimesOf(props)
  return times <= bound
    ? undefined
    : `loop/repeat '${name}': 'times' rendered to ${String(times)}, above its maxTimes of ${String(bound)}; raise maxTimes (at most ${String(MAX_REPEAT_TIMES)}) or send a smaller count`
}

/** How a rendered value reads in the refusal: text as given, anything else as JSON. */
const shown = (rendered: unknown): string =>
  typeof rendered === 'string' ? rendered : (JSON.stringify(rendered) ?? String(rendered))

/** The count of repetitions that ran, beside what the loop itself reports. */
const withCount = (outcome: ActionOutcome): ActionOutcome => {
  const output = outcome.output as Readonly<Record<string, unknown>> | undefined
  const iterations = output?.['iterations']
  return output === undefined
    ? outcome
    : { ...outcome, output: { ...output, count: typeof iterations === 'number' ? iterations : 0 } }
}

export const handleLoopRepeat: ActionHandler = (action, app, automation, runContext) =>
  Effect.gen(function* () {
    const name = String(action['name'] ?? '')
    const props = (action['props'] ?? {}) as Readonly<Record<string, unknown>>
    const authored = runContext === undefined ? props : authoredActionProps(runContext)
    const raw = authored['times']
    const rendered = runContext === undefined ? raw : resolveOwnProp(runContext, raw)
    const times = repetitionsOf(rendered)
    if (times === undefined) {
      return {
        status: 'failure',
        error: `loop/repeat '${name}' needs a whole number of repetitions from 0 to ${String(MAX_REPEAT_TIMES)}; 'times' rendered to ${shown(rendered)}`,
      } satisfies ActionOutcome
    }
    const unbounded = aboveMaxTimes(name, authored, times)
    if (unbounded !== undefined) return { status: 'failure', error: unbounded } as const
    if (runContext === undefined) return { status: 'success', output: { count: 0 } } as const
    const items = Array.from({ length: times }, (_value, index) => index + 1)
    return withCount(
      yield* loopOverItems({ action, app, automation, runContext, items, everyItem: true })
    )
  }).pipe(
    Effect.withSpan('automations.handle-loop-repeat', { attributes: actionAttributes(action) })
  )
