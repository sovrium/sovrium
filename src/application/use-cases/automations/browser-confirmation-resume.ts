/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Settling the confirmation a `browser/run` asked for before an irreversible
 * click (ADR-043 D9).
 *
 * Unlike an `approval/request` step — which already ran, so its run resumes
 * AFTER it — a browser step paused in its middle, with the live browser held
 * on the filled form. So its run resumes IN ITS OWN ROW, re-entering the
 * browser step itself (`run/resume-segment.ts`), which takes the held browser
 * back and clicks. A rejection closes the held browser and ends the run;
 * nothing is submitted.
 */

import { Clock, Effect } from 'effect'
import { AutomationRunRepository } from '@/application/ports/repositories/automations/automation-run-repository'
import { AutomationScheduler } from '@/application/ports/services/automation-scheduler'
import { BrowserDriver } from '@/application/ports/services/browser-driver'
import { keptForResumeOf } from '@/domain/models/app/automations/run-resume-cursor-service'
import { defaultActionHandlers } from './action-handlers'
import { errorAfterSends, sentBefore } from './action-handlers/browser/agent-sent'
import { expandRefActions, type ActionTemplateLike } from './expand-action-refs'
import { planConfirmationResume } from './run/resume-plan'
import { runResumedSegment } from './run/resume-segment'
import { dropEndedTargetHistory } from './run/run-history-drop'
import { forgetsErasedOverlay } from './run/run-refs-hand-over'
import { withHoldWritten } from './run/step-cancellation'
import type { ApprovalRunTarget } from './approval-run-target'
import type {
  ResolveApprovalError,
  ResolveApprovalResult,
  ResolveRequirements,
} from './resolve-automation-approval'
import type { App } from '@/domain/models/app'

/**
 * Why a rejected run ended: a browser agent's submission, or a `browser/run`
 * confirmation. `sent` is what the agent's run had already sent, each with a
 * person's approval, before the submission rejected here.
 */
const rejectionOf = (
  target: Pick<ApprovalRunTarget, 'automation' | 'stepIndex'>,
  sent: readonly string[]
): string => {
  const step = target.automation.actions[target.stepIndex] as
    { readonly operator?: unknown } | undefined
  if (step?.operator !== 'agent') {
    return 'The confirmation was rejected, so the browser was closed and nothing was submitted.'
  }
  return sent.length === 0
    ? 'submission_rejected: a person rejected the submission, so the browser was closed and nothing was sent.'
    : errorAfterSends(
        { sent },
        'submission_rejected: a person rejected the next submission, so the browser was closed and that one was not sent.'
      )
}

/** Whether the paused step is a browser step that asked before its click. */
export const isBrowserConfirmation = (
  target: Pick<ApprovalRunTarget, 'automation' | 'stepIndex'>
): boolean =>
  (target.automation.actions[target.stepIndex] as { readonly type?: unknown } | undefined)?.type ===
  'browser'

const actionsOf = (app: App, target: ApprovalRunTarget): readonly Record<string, unknown>[] =>
  expandRefActions(
    target.automation.actions as readonly unknown[] as readonly Record<string, unknown>[],
    (app.actions ?? []) as readonly unknown[] as ReadonlyArray<ActionTemplateLike>
  ) as readonly Record<string, unknown>[]

/** Resume the paused run in its own row, from the browser step. */
const resumeApproved = (input: {
  readonly runId: string
  readonly target: ApprovalRunTarget
  readonly app: App
}) =>
  Effect.gen(function* () {
    const runs = yield* AutomationRunRepository
    // Taken back to `running`, its hold written: its stall clock starts just before.
    const run = yield* withHoldWritten(
      input.runId,
      runs.updateStatus({ id: input.runId, status: 'running' }),
      (moved) => moved !== undefined
    )
    if (run === undefined) return
    const now = new Date(yield* Clock.currentTimeMillis)
    const plan = planConfirmationResume({
      actions: actionsOf(input.app, input.target),
      steps: yield* runs.findStepsByRunId(input.runId),
      stepIndex: input.target.stepIndex,
      resumedAt: now.toISOString(),
      kept: keptForResumeOf(run.resumeCursor).kept,
    })
    if (plan.kind === 'cancel') {
      yield* runs.finaliseRun({
        id: input.runId,
        status: 'cancelled',
        error: plan.error,
        completedAt: now,
        ...forgetsErasedOverlay({ source: input }),
      })
      yield* dropEndedTargetHistory(input.target, 'cancelled', input.runId)
      return
    }
    yield* runResumedSegment({
      app: input.app,
      handlers: defaultActionHandlers,
      automation: input.target.automation,
      automationId: run.automationId,
      run,
      segment: plan.segment,
    })
  })

/**
 * Settle a browser step's confirmation already claimed as `decision`: resume
 * the run on approval, or close the held browser and end the run.
 */
export const settleBrowserConfirmation = (input: {
  readonly runId: string
  readonly approvalId: string
  readonly target: ApprovalRunTarget
  readonly decision: 'approved' | 'rejected'
  readonly app: App
}): Effect.Effect<ResolveApprovalResult, ResolveApprovalError, ResolveRequirements> =>
  Effect.gen(function* () {
    const { runId, approvalId, decision } = input
    if (decision === 'rejected') {
      const driver = yield* BrowserDriver
      yield* driver.releaseHeld(runId)
      const runs = yield* AutomationRunRepository
      const steps = yield* runs.findStepsByRunId(runId)
      const paused = steps.find((step) => step.stepIndex === input.target.stepIndex)
      yield* runs.finaliseRun({
        id: runId,
        status: 'rejected',
        error: rejectionOf(input.target, sentBefore(paused?.output)),
        completedAt: new Date(yield* Clock.currentTimeMillis),
      })
      yield* dropEndedTargetHistory(input.target, 'rejected', runId)
      return { decision, runId, approvalId }
    }
    const scheduler = yield* AutomationScheduler
    const driver = yield* BrowserDriver
    yield* Effect.scoped(
      // Held for the resume's scope when no other caller holds the run already.
      Effect.andThen(scheduler.registerCancellationIfAbsent(runId), resumeApproved(input))
    ).pipe(
      // The resumed step takes the held browser back; a resume that never
      // reached it (the run was already settled, the automation changed, a
      // failure on the way) closes it here instead of leaving the filled form
      // open, and the next run waiting for its turn, until the hold runs out.
      Effect.ensuring(driver.releaseHeld(runId))
    )
    return { decision, runId, approvalId }
  }).pipe(Effect.withSpan('automations.settle-browser-confirmation'))
