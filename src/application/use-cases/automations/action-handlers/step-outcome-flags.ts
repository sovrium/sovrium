/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { AttemptClientErrorsField } from '../run/client-error'
import type { CallRejection } from './call-rejection'

/**
 * Two ways a step reports that it did not act without failing, and why a
 * failed request failed, as fields of `ActionOutcome` (`shared.ts`); and the
 * step an action runs on behalf of, as a field of `ActionRunContext`.
 */

/**
 * A connection whose credential reads from a `$env.` variable that is not set
 * on this instance: an integration the operator has not switched on, not a
 * failure.
 */
export interface UnconfiguredConnection {
  readonly connection: string
  /** The connection's declared label, when it declares one: what the reason names it by. */
  readonly label?: string | undefined
  /** The first unset variable a credential prop references. */
  readonly variable: string
}

/** A step that decided not to act and let the run go on. */
export interface StepSkip {
  /**
   * Set, with `status: 'success'`, when the step decided not to act — a bulk
   * send to a suppressed recipient: the step is recorded `skipped` with this
   * reason in its output, and the run goes on.
   */
  readonly skipped?: string
}

/** A failed request, as a script that called the action reads it. */
export interface RequestRejection {
  /**
   * Set on a failed request: why, as the rejection a script catches carries it
   * (`code`, plus `status` and `headers` when an answer arrived). Kept OFF
   * `output`, whose `error.code` the step publishes and templates read.
   */
  readonly rejection?: CallRejection
}

/** A step refused because its run reached its step ceiling (`run/step-budget.ts`). */
export interface RunCeilingReached {
  /**
   * Set, with `status: 'failure'`, when the step did not run because its run
   * reached `SOVRIUM_AUTOMATION_MAX_RUN_STEPS`: the failure's text, carried up
   * through every loop and path around it, never tolerated by
   * `continueOnError` or `continueOnItemError`. The run ends `failure`.
   */
  readonly runCeiling?: string
}

/** The flags of an outcome this module declares or, for a retried step, its attempts' client errors. */
export interface OutcomeFlags
  extends StepSkip, RequestRejection, RunCeilingReached, AttemptClientErrorsField {}

/** The step an action runs for: itself, or the step whose script, loop or path called it. */
export interface StepCallSite {
  /**
   * The name of the top-level step that dispatched this action, when it was
   * dispatched on a step's behalf (a script's `context.actions.*` call, a
   * loop's or a path's action). Absent, the action is the step itself.
   */
  readonly callingStep?: string
  /** The call depth of the run (0 for a run a trigger started); a request to the app's own origin adds one. */
  readonly callDepth?: number
  /** The record-event depth of the run (0 for a run no automation write started); a request to the app's own origin carries it. */
  readonly recordEventDepth?: number
}
