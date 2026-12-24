/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Clock, Effect } from 'effect'
import { AutomationRunRepository } from '@/application/ports/repositories/automations/automation-run-repository'
import {
  ConfigApplyRepository,
  type QueuedConfigAppliedRun,
  type QueuedConfigAppliedRunInput,
} from '@/application/ports/repositories/automations/config-apply-repository'
import { AutomationFiberBridge } from '@/application/ports/services/automation-fiber-bridge'
import { isAutomationOperationallyEnabled } from '@/domain/models/app/automations/automation-operational-state'
import { isConfidentialRun } from '@/domain/models/app/automations/confidential-run-service'
import {
  configAppliedTriggerData,
  planConfigApply,
  type ConfigApplySource,
  type ConfigApplyState,
} from '@/domain/models/app/automations/trigger/config-applied-service'
import {
  triggerNamedOrFirst,
  triggerOfType,
} from '@/domain/models/app/automations/trigger-entries-service'
import { triggerEntryName } from '@/domain/models/app/automations/trigger-list-validation'
import { defaultActionHandlers } from './action-handlers/registry'
import { resolveAutomationIdSilent } from './dispatch-automation-trigger'
import { loadPausedAutomationNames } from './paused-automation-names'
import { executeAutomationRun } from './run-automation'
import type { TriggerData } from './resolve-trigger-data'
import type { ExecuteAutomationRunRequirements } from './run-automation'
import type { AutomationPauseRepository } from '@/application/ports/repositories/automations/automation-pause-repository'
import type { App } from '@/domain/models/app'

/** One apply of a configuration, as checksums: what the process is now running. */
export interface ConfigAppliedInput {
  readonly app: App
  readonly current: ConfigApplyState
  readonly source: ConfigApplySource
  readonly appliedAt: Date
}

/** The services an apply reads and writes. */
export type ConfigAppliedRequirements =
  | ConfigApplyRepository
  | ExecuteAutomationRunRequirements
  | AutomationPauseRepository
  | AutomationFiberBridge

type Automation = NonNullable<App['automations']>[number]

/** The enabled automations of `app` listening for a configuration being applied. */
const listeningAutomations = (app: App, paused: ReadonlySet<string>): readonly Automation[] =>
  (app.automations ?? []).filter(
    (automation) =>
      isAutomationOperationallyEnabled(automation, paused) &&
      triggerOfType(automation, 'config-applied') !== undefined
  )

/** The queued run of each listening automation, with what it receives. */
const plannedRuns = (automations: readonly Automation[], triggerData: TriggerData) =>
  Effect.forEach(automations, (automation) =>
    Effect.gen(function* () {
      const trigger = triggerOfType(automation, 'config-applied')
      const automationId = yield* resolveAutomationIdSilent(automation.name, automation)
      if (trigger === undefined || automationId === undefined) return []
      const run: QueuedConfigAppliedRunInput = {
        automationId,
        triggerName: triggerEntryName(trigger),
        triggerData,
        confidential: isConfidentialRun({ automation }),
      }
      return [run]
    })
  ).pipe(Effect.map((runs) => runs.flat()))

/**
 * Start one queued run on the server's own runtime, never awaited: the start,
 * or the reload's swap, goes on at once. A run whose automation is gone,
 * paused, disabled or no longer listens is cancelled with that reason instead,
 * so no queued run waits forever.
 */
const startQueuedRun =
  (app: App, paused: ReadonlySet<string>) => (queued: QueuedConfigAppliedRun) =>
    Effect.gen(function* () {
      const ledger = yield* ConfigApplyRepository
      const now = new Date(yield* Clock.currentTimeMillis)
      if (!(yield* ledger.claimQueuedRun(queued.runId, now))) return
      const runs = yield* AutomationRunRepository
      const row = yield* runs.findById(queued.runId)
      const automation = listeningAutomations(app, paused).find(
        (entry) => entry.name === row?.automationName
      )
      if (row === undefined || automation === undefined) {
        yield* runs.finaliseRun({
          id: queued.runId,
          status: 'cancelled',
          error: 'The automation no longer runs when a configuration is applied',
          completedAt: now,
        })
        return
      }
      const execution = executeAutomationRun({
        name: automation.name,
        automation,
        trigger: triggerNamedOrFirst(automation, row.triggerName ?? undefined),
        automationId: row.automationId,
        app,
        triggerData: (row.triggerData ?? {}) as TriggerData,
        handlers: defaultActionHandlers,
        userId: undefined,
        persistedRunId: queued.runId,
        // A run queued ahead of its start: flood protection admits it as it starts.
        queuedOpening: { queuedAt: queued.queuedAt },
      }).pipe(Effect.asVoid)
      const bridge = yield* AutomationFiberBridge
      // Tracked by the server's background-run registry, which drains it at a stop.
      yield* Effect.forkDetach(bridge.trackBackground('config-applied', execution))
    }).pipe(
      Effect.tapCause((cause) =>
        Effect.logError('[automation:config-applied] a queued run was not started', cause)
      ),
      // effect-swallow: logged above; a run still queued is started by the next apply or boot.
      Effect.ignoreCause
    )

/**
 * Record an apply of the configuration and, the first time this database
 * records its version, queue one run per listening automation in the same
 * transaction; then start every queued run, this apply's and any a stop left
 * behind, without waiting for any of them.
 *
 * A configuration is announced once per database: a restart on it, a process
 * still on an earlier one, or a return to an earlier one records and queues
 * nothing. The row is recorded whether or not an automation listens, so the
 * next apply always has a version to name as the one it replaced.
 *
 * The runs are the operator's, like a schedule's: no person started them, they
 * act with each automation's own run-as identity, and they receive versions
 * and paths only, never the configuration's content. A failure is logged and
 * absorbed: the configuration is already applied.
 */
export const triggerConfigAppliedAutomations = (
  input: ConfigAppliedInput
): Effect.Effect<void, never, ConfigAppliedRequirements> =>
  Effect.gen(function* () {
    const ledger = yield* ConfigApplyRepository
    const paused = yield* loadPausedAutomationNames
    const latest = yield* ledger.latest
    const claim = planConfigApply(latest, input.current, input)
    if (claim !== undefined) {
      const triggerData: TriggerData = configAppliedTriggerData(claim, latest)
      const runs = yield* plannedRuns(listeningAutomations(input.app, paused), triggerData)
      yield* ledger.recordAndQueue(claim, runs)
    }
    const queued = yield* ledger.queuedRuns
    yield* Effect.forEach(queued, startQueuedRun(input.app, paused), { discard: true })
  }).pipe(
    Effect.tapCause((cause) => Effect.logError('[automation:config-applied] failure', cause)),
    // effect-swallow: the configuration is applied either way; a run that cannot start is logged and never fails the start or the reload.
    Effect.ignoreCause,
    Effect.withSpan('automations.trigger-config-applied-automations', {
      attributes: { source: input.source },
    })
  )
