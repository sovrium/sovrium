/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Flood protection (`concurrency.floodProtection`), as the run loop reads it:
 * the threshold and its window, who is asked to release a burst, and which
 * starts may be held at all.
 *
 * A start is held when at least `runs` runs of the automation were created in
 * the trailing `withinSeconds`, held ones included. Only a start nobody made
 * by hand is held: a webhook call, a schedule, a record event, a form
 * submission. A run a person starts (the manual trigger, a record button, a
 * page action, the MCP and chat tools) and a run another automation calls are
 * never held, though they count. A resumption, a retry, a replay and a release
 * are not starts.
 */

/** The window when `withinSeconds` is omitted. */
export const DEFAULT_FLOOD_WINDOW_SECONDS = 60

/** Who is asked to release a burst: `all-admins`, or literal emails and role names. */
export type FloodApprovers = 'all-admins' | readonly string[]

/** An automation's flood protection, resolved. */
export interface FloodPlan {
  readonly runs: number
  readonly windowMs: number
  readonly approvers: FloodApprovers | undefined
}

interface FloodSource {
  readonly concurrency?: {
    readonly floodProtection?: {
      readonly runs: number
      readonly withinSeconds?: number | undefined
      readonly approvers?: FloodApprovers | undefined
    }
  }
}

/** The automation's flood protection, or `undefined` when it declares none. */
export const floodPlanOf = (automation: FloodSource): FloodPlan | undefined => {
  const flood = automation.concurrency?.floodProtection
  if (flood === undefined) return undefined
  return {
    runs: flood.runs,
    windowMs: (flood.withinSeconds ?? DEFAULT_FLOOD_WINDOW_SECONDS) * 1000,
    approvers: flood.approvers,
  }
}

/** The trigger types a person or another automation starts: never held. */
const NEVER_HELD_TRIGGERS: ReadonlySet<string> = new Set(['manual', 'automation-call'])

/** What decides whether a start may be held. */
export interface StartFacts {
  readonly triggerType: string
  readonly startedByHand: boolean
  readonly callDepth: number
  /** A resumption, retry, replay or release: not a start. */
  readonly continuation: boolean
}

/** Whether this start may be held by flood protection. */
export const isHoldableStart = (facts: StartFacts): boolean =>
  !facts.startedByHand &&
  facts.callDepth === 0 &&
  !facts.continuation &&
  !NEVER_HELD_TRIGGERS.has(facts.triggerType)

/** The verdict on a start: run it, or hold it (and whether it opens a burst). */
export type FloodVerdict =
  { readonly kind: 'run' } | { readonly kind: 'hold'; readonly opensBurst: boolean }

/**
 * Judge a start against the count of runs created in the window: held when
 * `started` reached the threshold; it opens a burst when no run in the
 * window was held before it.
 */
export const judgeStart = (
  plan: FloodPlan,
  count: { readonly started: number; readonly held: number }
): FloodVerdict =>
  count.started >= plan.runs ? { kind: 'hold', opensBurst: count.held === 0 } : { kind: 'run' }

/** The message of the approval request a burst opens. */
export const floodApprovalMessage = (automation: string): string =>
  `Release the held runs of ${automation}?`
