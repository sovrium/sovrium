/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Where the connections of an app are used, and how the last call to each went:
 * the automations that call it, read from the configuration, and the newest run of
 * those steps, read from the run history.
 */

import { Effect } from 'effect'
import {
  AdminAutomationsRepository,
  type AdminAutomationsDatabaseError,
  type LatestStepRun,
  type StepLatestRun,
} from '@/application/ports/repositories/automations/admin-automations-repository'
import { shownRunError } from '@/application/use-cases/automations/run-password-view'
import {
  connectionUsesOf,
  latestRunOfUses,
  type ConnectionUse,
} from '@/domain/models/app/connections/connection-usage-service'
import type { RunReads } from './attention-cells'
import type { AutomationRunRepository } from '@/application/ports/repositories/automations/automation-run-repository'
import type { RunHistoryJudge } from '@/application/ports/services/run-history-judge'
import type { App } from '@/domain/models/app'

/** Where a connection is used and when a call to it last ran. */
export interface ConnectionUsage {
  readonly uses: readonly ConnectionUse[]
  readonly lastRun: LatestStepRun | undefined
}

/** What reading a connection's usage from the run history takes. */
export type UsageServices = RunReads | AutomationRunRepository | RunHistoryJudge

/** The latest run of a step, its error as the page of its run shows it. */
const asShown = (
  app: App,
  lastRun: StepLatestRun | undefined
): Effect.Effect<LatestStepRun | undefined, never, AutomationRunRepository | RunHistoryJudge> =>
  lastRun?.status === 'failed'
    ? Effect.map(shownRunError(app, { id: lastRun.runId, error: lastRun.error }), (error) => ({
        ...lastRun,
        error,
      }))
    : Effect.succeed(lastRun)

/**
 * Read where each of `names` is used, then the newest run of the steps that
 * call it — the latest run of every such step in ONE grouped read, each
 * connection then picking its newest among its own steps.
 */
export const usagesOf = (
  app: App,
  names: readonly string[]
): Effect.Effect<
  ReadonlyMap<string, ConnectionUsage>,
  AdminAutomationsDatabaseError,
  UsageServices
> =>
  Effect.gen(function* () {
    const usesByName = names.map((name) => [name, connectionUsesOf(app.automations, name)] as const)
    const steps = [
      ...new Map(
        usesByName.flatMap(([, uses]) =>
          uses.flatMap((use) =>
            use.stepNames.map(
              (stepName) =>
                [
                  JSON.stringify([use.name, stepName]),
                  { automationName: use.name, stepName },
                ] as const
            )
          )
        )
      ).values(),
    ]
    const runs = yield* (yield* AdminAutomationsRepository).findLatestRunPerStep(steps)
    return new Map(
      yield* Effect.forEach(usesByName, ([name, uses]) =>
        Effect.map(
          asShown(app, latestRunOfUses(uses, runs)),
          (lastRun) => [name, { uses, lastRun }] as const
        )
      )
    )
  }).pipe(Effect.withSpan('admin.connection-usages'))
