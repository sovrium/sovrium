/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Flood protection at a run's start (`concurrency.floodProtection`).
 *
 * A start that may be held is judged under the automation's flood gate, an
 * in-process slot of one: the count of the runs created in the trailing
 * window (one read of the composite index on `automation_id`, `created_at`)
 * and the run's own insert happen together, so two simultaneous starts cannot
 * both pass the threshold. Several server processes count each other's runs,
 * since the table is shared, but may each admit one start at the threshold at
 * the same instant.
 *
 * In an app serving several organisations the runs of each are counted, held
 * and asked about apart, and those working in none together: what one sends
 * holds up nothing of another.
 *
 * A held run is recorded `held` with its whole trigger data, whatever the
 * trigger's `history`, runs no step and sends nothing. The first held run of a
 * burst (none held in the window before it) writes the `automation.flood.held`
 * audit entry and, under `approvers`, opens one approval request on itself.
 * A read that fails lets the start run: flood protection never loses a run.
 */

import { Effect } from 'effect'
import { AutomationRunRepository } from '@/application/ports/repositories/automations/automation-run-repository'
import { AutomationScheduler } from '@/application/ports/services/automation-scheduler'
import { MessageRun } from '@/application/ports/services/message-run'
import { ProcessEnv } from '@/application/ports/services/process-env'
import { emitAuditEvent } from '@/application/use-cases/admin/audit-log-emit'
import { AUDIT_ACTIONS } from '@/domain/models/api/admin/audit-log/action-catalog'
import { resolveActorUserId } from '@/domain/models/app/auth/guest-session'
import {
  floodApprovalMessage,
  floodPlanOf,
  isHoldableStart,
  judgeStart,
  type FloodPlan,
} from '@/domain/models/app/automations/flood-protection-service'
import { withoutUnkeptMarks } from '@/domain/models/app/automations/replaced-values-service'
import { boundStoredTriggerBody } from '@/domain/models/app/automations/stored-trigger-body-service'
import { triggerEntryName } from '@/domain/models/app/automations/trigger-list-validation'
import { resolveAutomationApprovalEmailsPerHour } from '@/domain/models/process-env/automation-run-ceilings'
import { instanceZoneId } from '@/domain/models/process-env/timezone'
import { logError } from '@/infrastructure/logging/logger'
import { devTimelineCreatedAt } from '@/infrastructure/process/server-boot-instant'
import { insertApprovalRequest, pinRequestApprovers } from '../action-handlers/approval'
import { emailApprovalRequest } from '../approval-email'
import { startInTrackedBackground } from '../tracked-background'
import { withheldOf } from './handed-values'
import { organizationOfRun } from './run-organization-reach'
import { forgetsErasedOverlay, readsOfRun, refsOverlay } from './run-refs-hand-over'
import { persistQueuedRun } from './run-row-start'
import { wordAtStart } from './run-word'
import type { ExecuteAutomationRunInput, RunRequirements } from './types'

/** The flood gate of an automation: a scheduler slot of one under its own key. */
const floodGateKey = (automation: string): string => `flood-protection:${automation}`

/** What a start became: queued under its id, or held. */
export type FloodStart =
  | { readonly kind: 'queued'; readonly runId: string | undefined }
  | { readonly kind: 'held'; readonly runId: string; readonly opensBurst: boolean }

/** Whether `input` is a start flood protection may hold. */
const holdable = (input: ExecuteAutomationRunInput): boolean =>
  isHoldableStart({
    triggerType: input.trigger.type,
    startedByHand: input.startedByHand === true,
    callDepth: input.callDepth ?? 0,
    continuation:
      (input.persistedRunId !== undefined && input.queuedOpening === undefined) ||
      input.skipActionNames !== undefined ||
      input.seedOutputs !== undefined ||
      input.relay !== undefined ||
      input.checkStarterStanding === true,
  })

/**
 * The run's row recorded `held`, with its whole trigger data, the account
 * whose action started it (a record's writer, a form's signed-in respondent)
 * and the trigger record's reference, in the one insert: her data export and
 * her erasure reach a held run as they reach every run. A release still runs
 * it as its `runAs` account or the system, never as her.
 */
const persistHeldRun = (input: ExecuteAutomationRunInput) =>
  Effect.gen(function* () {
    const repo = yield* AutomationRunRepository
    const triggerName = triggerEntryName(input.trigger)
    const starter = resolveActorUserId(input.userId)
    const { refs = [] } = refsOverlay(
      readsOfRun({ source: input, triggerData: input.triggerData, steps: [] })
    )
    const created = yield* repo.create({
      automationId: input.automationId,
      ...(yield* organizationOfRun),
      status: 'held',
      triggerName,
      messageRunId: yield* MessageRun,
      // Whole, as every row of a run that may go on (`handed-values.ts`); a call is never held.
      triggerData: boundStoredTriggerBody(withoutUnkeptMarks(input.triggerData)),
      ...withheldOf(
        input.triggerData,
        input.writeOnly,
        [],
        wordAtStart(input.app, input.name, input.writeOnly)
      ),
      ...(starter === undefined ? {} : { triggeredByUserId: starter }),
      refs,
      ...forgetsErasedOverlay({ source: input }),
      ...devTimelineCreatedAt(),
    })
    return created.id
  })

/**
 * The row of a start: a run a form's opening already queued keeps its own
 * row (held by a status change), any other is inserted now.
 */
const persistStart = (input: ExecuteAutomationRunInput, held: boolean) =>
  Effect.gen(function* () {
    const { persistedRunId } = input
    if (input.queuedOpening === undefined || persistedRunId === undefined) {
      return held ? yield* persistHeldRun(input) : yield* persistQueuedRun(input)
    }
    if (held) {
      yield* (yield* AutomationRunRepository).updateStatus({ id: persistedRunId, status: 'held' })
    }
    return persistedRunId
  })

/** The count of the window, less the opening's own row when it was written inside it. */
const startsBefore = (
  input: ExecuteAutomationRunInput,
  sinceMs: number,
  counted: { readonly started: number; readonly held: number }
) => {
  const queuedAt = input.queuedOpening?.queuedAt.getTime()
  const own = queuedAt !== undefined && queuedAt >= sinceMs ? 1 : 0
  return { ...counted, started: Math.max(0, counted.started - own) }
}

/** Count the window and insert the run, under the automation's flood gate. */
const judgeAndPersist = (input: ExecuteAutomationRunInput, plan: FloodPlan) =>
  Effect.scoped(
    Effect.gen(function* () {
      // The slot is given back when this scope closes; the early release is not needed.
      yield* Effect.asVoid((yield* AutomationScheduler).admit(floodGateKey(input.name), 1))
      const repo = yield* AutomationRunRepository
      const since = new Date(Date.now() - plan.windowMs)
      const counted = yield* repo
        .countStartsSince({ automationId: input.automationId, since })
        .pipe(
          Effect.tapCause((cause) =>
            Effect.sync(() =>
              logError('[automations] flood protection could not count the window', cause)
            )
          ),
          // effect-swallow: logged above; an uncounted start runs rather than being lost.
          Effect.orElseSucceed(() => undefined)
        )
      const verdict =
        counted === undefined
          ? ({ kind: 'run' } as const)
          : judgeStart(plan, startsBefore(input, since.getTime(), counted))
      if (verdict.kind === 'run') {
        return { kind: 'queued', runId: yield* persistStart(input, false) } satisfies FloodStart
      }
      const held = yield* Effect.result(persistStart(input, true))
      if (held._tag === 'Failure' || held.success === undefined) {
        logError(
          '[automations] a held run could not be recorded; it runs instead',
          held._tag === 'Failure' ? held.failure : undefined
        )
        return { kind: 'queued', runId: yield* persistStart(input, false) } satisfies FloodStart
      }
      return {
        kind: 'held',
        runId: held.success,
        opensBurst: verdict.opensBurst,
      } satisfies FloodStart
    })
  )

/** Ask the burst's approvers to release it: one request on its first held run, and its email. */
const openBurstApproval = (input: ExecuteAutomationRunInput, plan: FloodPlan, runId: string) =>
  Effect.gen(function* () {
    if (plan.approvers === undefined) return
    const approvers = yield* pinRequestApprovers(plan.approvers)
    const message = floodApprovalMessage(input.name)
    const requestId = yield* insertApprovalRequest({
      message,
      timeoutSeconds: undefined,
      expiresAt: undefined,
      runId,
      stepIndex: 0,
      approvers,
    })
    // A burst's request names no record and no table: only its id is ever answered.
    if (typeof requestId !== 'string') return
    const env = yield* ProcessEnv
    yield* startInTrackedBackground(
      'approval',
      emailApprovalRequest({
        app: input.app,
        automationName: input.name,
        requestId,
        message,
        approvers,
        props: {},
        expiresAt: undefined,
        emailsPerHour: resolveAutomationApprovalEmailsPerHour(env),
        timeZone: instanceZoneId(env),
      })
    )
  })

/** The burst's audit entry: the automation and its threshold, never trigger data. */
const auditBurst = (input: ExecuteAutomationRunInput, plan: FloodPlan) =>
  emitAuditEvent({
    action: AUDIT_ACTIONS.AUTOMATION_FLOOD_HELD,
    actor: { id: null, type: 'system', role: 'system' },
    resourceId: input.name,
    severity: 'warning',
    result: 'success',
    metadata: { automation: input.name, runs: plan.runs, withinSeconds: plan.windowMs / 1000 },
  })

/**
 * Persist the start of a run under flood protection: `undefined` when the
 * automation declares none or the start may not be held (the caller persists
 * it as ever), else what the start became.
 */
export const admitUnderFloodProtection = (
  input: ExecuteAutomationRunInput
): Effect.Effect<FloodStart | undefined, never, RunRequirements> =>
  Effect.gen(function* () {
    const plan = floodPlanOf(input.automation)
    if (plan === undefined || !holdable(input)) return undefined
    const start = yield* judgeAndPersist(input, plan)
    // A caller waiting on the run's id (an asynchronous webhook) is told it.
    if (start.kind === 'held' && input.onPersisted !== undefined) {
      const cb = input.onPersisted
      cb(start.runId)
    }
    if (start.kind === 'held' && start.opensBurst) {
      yield* auditBurst(input, plan)
      yield* openBurstApproval(input, plan, start.runId)
    }
    return start
  }).pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() => logError('[automations] flood protection could not judge a start', cause))
    ),
    // effect-swallow: logged above; the start is persisted as any other, never lost.
    Effect.orElseSucceed(() => undefined),
    Effect.withSpan('automations.flood-admission', {
      attributes: { 'automation.name': input.name },
    })
  )
