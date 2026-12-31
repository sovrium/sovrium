/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A resolved approval resumes the run that paused on it, IN ITS OWN ROW.
 *
 * An approval parks its run (`run-park.ts`) as a long wait does: the run waits
 * `waiting-approval` with a resume cursor naming the approval step and every
 * path or loop around it. Once the request is approved (or rejected under
 * `onReject: continue`) the run is taken back to `running` and resumed from
 * that cursor (`run/resume-plan.ts`, `run/resume-segment.ts`): the approval
 * step reads the decision, the steps after it — in its branch or loop body,
 * then after them — run once, and the steps before it keep the outputs their
 * rows recorded. The run that paused is the run that ends, so the history
 * holds one run per trigger, and no request is ever asked again.
 *
 * A run paused before approvals parked has no cursor: its tail still runs in a
 * new row (`resume-past-approval.ts`), as it did when it paused.
 */

import { Clock, Effect } from 'effect'
import { AutomationRunRepository } from '@/application/ports/repositories/automations/automation-run-repository'
import { AutomationScheduler } from '@/application/ports/services/automation-scheduler'
import { parseResumeCursor } from '@/domain/models/app/automations/run-resume-cursor-service'
import { defaultActionHandlers } from './action-handlers'
import { expandRefActions, type ActionTemplateLike } from './expand-action-refs'
import { resumePastApproval } from './resume-past-approval'
import { planResume } from './run/resume-plan'
import { runResumedSegment } from './run/resume-segment'
import { dropEndedTargetHistory } from './run/run-history-drop'
import { forgetsErasedOverlay } from './run/run-refs-hand-over'
import { withHoldWritten } from './run/step-cancellation'
import type { ApprovalRunTarget } from './approval-run-target'
import type {
  ApplyApprovalOutcomeInput,
  ResolveApprovalError,
  ResolveApprovalResult,
  ResolveRequirements,
} from './resolve-automation-approval'

/**
 * Record what was decided on the approval's own step row — for a run that
 * ends on the rejection. An approval inside a path or a loop has no row of its
 * own (its container's row holds it), so the request row is its record.
 */
export const recordDecision = (
  target: Pick<ApprovalRunTarget, 'stepIndex' | 'resumeCursor'>,
  runId: string,
  output: Readonly<Record<string, unknown>>
): Effect.Effect<void, ResolveApprovalError, AutomationRunRepository> =>
  Effect.gen(function* () {
    const frames = parseResumeCursor(target.resumeCursor)?.frames ?? []
    if (frames.length > 1) return
    const runs = yield* AutomationRunRepository
    // A parked run's approval row is the last one written for the step its
    // cursor names: after a `flow/goto` jumped back, the request's `stepIndex`
    // (the action's position) names an earlier pass's row instead.
    const parkedOn = frames[0]?.step
    const row =
      parkedOn === undefined
        ? undefined
        : (yield* runs.findStepsByRunId(runId)).findLast((step) => step.actionName === parkedOn)
    yield* runs.recordStepOutput({ runId, stepIndex: row?.stepIndex ?? target.stepIndex, output })
  }).pipe(Effect.withSpan('automations.record-approval-decision'))

const actionsOf = (input: ApplyApprovalOutcomeInput): readonly Record<string, unknown>[] =>
  expandRefActions(
    input.target.automation.actions as readonly unknown[] as readonly Record<string, unknown>[],
    (input.app.actions ?? []) as readonly unknown[] as ReadonlyArray<ActionTemplateLike>
  ) as readonly Record<string, unknown>[]

/** Take the parked run back and run it on from its approval, in its own row. */
const resumeInPlace = (
  input: ApplyApprovalOutcomeInput,
  output: Readonly<Record<string, unknown>>
) =>
  Effect.gen(function* () {
    const { runId, target } = input
    const runs = yield* AutomationRunRepository
    const cursor = parseResumeCursor(target.resumeCursor)
    // Taken back to `running`, its hold written: its stall clock starts just before.
    const run = yield* withHoldWritten(
      runId,
      runs.updateStatus({ id: runId, status: 'running' }),
      (moved) => moved !== undefined
    )
    if (run === undefined || cursor === undefined) return
    const now = new Date(yield* Clock.currentTimeMillis)
    const plan = planResume({
      actions: actionsOf(input),
      cursor,
      steps: yield* runs.findStepsByRunId(runId),
      resumedAt: now.toISOString(),
      answer: output,
    })
    if (plan.kind === 'cancel') {
      yield* runs.finaliseRun({
        id: runId,
        status: 'cancelled',
        error: plan.error,
        completedAt: now,
        ...forgetsErasedOverlay({ source: input }),
      })
      yield* dropEndedTargetHistory(target, 'cancelled', runId)
      return
    }
    yield* runResumedSegment({
      app: input.app,
      handlers: input.handlers ?? defaultActionHandlers,
      automation: target.automation,
      automationId: run.automationId,
      run,
      segment: plan.segment,
    })
  })

/**
 * Resume the paused run past its resolved approval: in its own row when it
 * parked on the approval, in a new row for a run paused before approvals did.
 */
export const resumeApproval = (
  input: ApplyApprovalOutcomeInput,
  approvalStepName: string | undefined,
  output: Readonly<Record<string, unknown>>
): Effect.Effect<ResolveApprovalResult, ResolveApprovalError, ResolveRequirements> =>
  Effect.gen(function* () {
    const { runId, approvalId, decision, target } = input
    if (parseResumeCursor(target.resumeCursor) === undefined) {
      yield* recordDecision(target, runId, output)
      return yield* resumePastApproval(input, approvalStepName, output)
    }
    const scheduler = yield* AutomationScheduler
    // Held for the resume's scope when no other caller holds the run already.
    yield* Effect.scoped(
      Effect.andThen(scheduler.registerCancellationIfAbsent(runId), resumeInPlace(input, output))
    )
    return { decision, runId, approvalId } as const
  }).pipe(Effect.withSpan('automations.resume-approval'))
