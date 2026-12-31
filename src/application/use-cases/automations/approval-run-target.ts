/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The paused run an approval resolves, as a person's answer, an email link
 * and the timeout and reminder sweeps all read it: its automation, its trigger
 * payload, the request's position and deadline, and who it resumes as.
 */

import { Effect } from 'effect'
import { AutomationRunRepository } from '@/application/ports/repositories/automations/automation-run-repository'
import { messageRunOf } from '@/domain/models/app/automations/mail-origin-service'
import { parseRelay, type RunRelay } from '@/domain/models/app/automations/run-relay-service'
import {
  handStarterOfStoredRun,
  type StoredHandStarter,
  type StoredRunStarter,
} from '@/domain/models/app/automations/run-starter-service'
import { triggerNamedOrFirst } from '@/domain/models/app/automations/trigger-entries-service'
import type { TriggerData } from './resolve-trigger-data'
import type { AutomationRunDatabaseError } from '@/application/ports/repositories/automations/automation-run-repository'
import type { App } from '@/domain/models/app'
import type { Trigger } from '@/domain/models/app/automations/trigger'

/** Why the paused run of an approval cannot be loaded. */
export type ApprovalRunTargetError =
  | { readonly _tag: 'AutomationRunNotFound'; readonly runId: string }
  | { readonly _tag: 'AutomationNotFound'; readonly name: string }
  | AutomationRunDatabaseError

/** The persisted `triggerData` as a `TriggerData`; a null or non-object payload reads as `{}`. */
const coerceTriggerData = (raw: unknown): TriggerData =>
  raw === null || raw === undefined || typeof raw !== 'object' ? {} : (raw as TriggerData)

/**
 * Who the resumed run writes as. A run a person started by hand resumes as
 * that person: the approval gates WHEN the tail runs, never WHOSE
 * rights it runs with. Any other run resumes system-side — and a resume after a
 * TIMEOUT reads the same record, never the sweep's context.
 */
type StartedBy = StoredHandStarter | { readonly userId: undefined }

const startedByOf = (run: StoredRunStarter): StartedBy =>
  handStarterOfStoredRun(run) ?? { userId: undefined }

/**
 * The paused run an approval resolves: its automation and trigger entry, its
 * trigger payload, the request's position and deadline, and who it resumes as.
 */
export interface ApprovalRunTarget {
  readonly stepIndex: number
  readonly expiresAt: Date | null
  readonly automation: NonNullable<App['automations']>[number]
  readonly trigger: Trigger
  readonly triggerData: TriggerData
  readonly follows?: boolean | undefined // what the paused run says of its passwords
  readonly startedBy: StartedBy
  /** The paused run's relay, which the resumed run keeps. */
  readonly relay: RunRelay | undefined
  readonly messageRunId: string | undefined // the run the message that led to it started
  readonly filesLedger: unknown // the paused run's file ledgers, raw
  readonly resumeCursor?: unknown // where a parked run resumes from, raw
  readonly stepExecutions: number // what the paused run executed: its resumed tail counts from it
  readonly confidential: boolean // marked when it started: its resumed tail is confidential too
}

/**
 * Load the paused run an approval links to and the automation it belongs to.
 * Shared by a person's resolution and the timeout sweep.
 */
export const loadApprovalRunTarget = (input: {
  readonly runId: string
  readonly approval: { readonly stepIndex: number; readonly expiresAt: Date | null }
  readonly app: App
}): Effect.Effect<ApprovalRunTarget, ApprovalRunTargetError, AutomationRunRepository> =>
  Effect.gen(function* () {
    const { runId, approval, app } = input
    const runRepo = yield* AutomationRunRepository
    const run = yield* runRepo.findById(runId)
    if (run === undefined) {
      return yield* Effect.fail({ _tag: 'AutomationRunNotFound' as const, runId })
    }
    const automation = app.automations?.find((a) => a.name === run.automationName)
    if (automation === undefined) {
      return yield* Effect.fail({ _tag: 'AutomationNotFound' as const, name: run.automationName })
    }
    const trigger = triggerNamedOrFirst(automation, run.triggerName)
    return {
      stepIndex: approval.stepIndex,
      expiresAt: approval.expiresAt,
      automation,
      trigger,
      triggerData: coerceTriggerData(run.triggerData),
      follows: run.follows,
      startedBy: startedByOf(run),
      relay: parseRelay(run.relay),
      messageRunId: messageRunOf(run, trigger),
      filesLedger: run.filesLedger,
      resumeCursor: run.resumeCursor,
      stepExecutions: run.stepExecutions ?? 0,
      confidential: run.confidential === true,
    }
  }).pipe(Effect.withSpan('automations.load-approval-run-target'))
