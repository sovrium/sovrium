/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect, Layer } from 'effect'
import {
  AutomationScheduler,
  type SchedulerFigures,
} from '@/application/ports/services/automation-scheduler'
import { MetricsExposition } from '@/application/ports/services/metrics-exposition'
import { ServerEnv } from '@/application/ports/services/server-env'
import { countBackgroundRuns } from '@/infrastructure/automations/background-runs'
import { sqliteGateFigures } from '@/infrastructure/database/drizzle/db-bun'
import { presenceWaitingWrites } from '@/infrastructure/server/cache/server-presence'
import { ServerState } from '@/infrastructure/server/server-state'
import { codeStepWorkerFigures, recordAutomationWorkFigures } from './automation-work-metrics'
import { startEventLoopDelaySampler } from './event-loop-delay'
import { emitMetric } from './observability-runtime'
import { prometheusExposition } from './prometheus-exposition'
import { recordRuntimeFigures } from './runtime-metrics'
import { getTelemetryConfig } from './telemetry-config'

/** How often the runtime figures are refreshed for the OTLP push, which reads the registry on its own. */
const PUSH_REFRESH_MS = 5000

/**
 * Record what the server does outside a request (`automation-work-metrics.ts`):
 * this server's runs holding and waiting for a slot, the background work in
 * flight, the code-step workers, and what waits for the database.
 */
const recordWorkFigures = (scheduler: Effect.Effect<SchedulerFigures>): Effect.Effect<void> =>
  Effect.flatMap(scheduler, (slots) => {
    const writeWaiting = presenceWaitingWrites()
    const sqliteGate = sqliteGateFigures()
    return recordAutomationWorkFigures({
      byName: slots.byName,
      activePeak: slots.activePeak,
      backgroundInFlight: countBackgroundRuns(),
      codeStepWorkers: codeStepWorkerFigures(),
      ...(writeWaiting === undefined ? {} : { writeWaiting }),
      ...(sqliteGate === undefined ? {} : { sqliteGate }),
    })
  })

/**
 * Live `MetricsExposition`: the exposition of the process-wide metric registry,
 * the server's runtime figures (`runtime-metrics.ts`) and its work outside a
 * request (`automation-work-metrics.ts`) recorded just before.
 *
 * The event-loop delay sampler is a resource of this server's runtime: started
 * when the scrape endpoint (`SOVRIUM_METRICS_TOKEN`) or the OTLP metrics push
 * is on, stopped when the runtime is released. With both off nothing samples,
 * and nothing reads the exposition.
 */
export const MetricsExpositionLive = Layer.effect(
  MetricsExposition,
  Effect.gen(function* () {
    const scrapeOn = (yield* ServerEnv).metricsToken !== undefined
    // This server's admission, once its app is mounted: its queue and refusals per class.
    const { requestAdmission } = yield* ServerState
    const admission = () => requestAdmission.queue?.figures()
    // This server's runs holding and waiting for a slot.
    const { figures: slots } = yield* AutomationScheduler
    const pushOn = getTelemetryConfig().metricsExport !== undefined
    if (!scrapeOn && !pushOn) return { exposition: prometheusExposition }

    const refreshedAt = { at: 0 }
    const sampler = yield* Effect.acquireRelease(
      Effect.sync(() =>
        startEventLoopDelaySampler(
          pushOn
            ? () => {
                const now = Date.now()
                if (now - refreshedAt.at < PUSH_REFRESH_MS) return
                refreshedAt.at = now
                emitMetric(
                  Effect.andThen(
                    recordRuntimeFigures(sampler.read(), admission()),
                    recordWorkFigures(slots)
                  )
                )
              }
            : undefined
        )
      ),
      (running) => Effect.sync(() => running.stop())
    )
    return {
      exposition: Effect.suspend(() => recordRuntimeFigures(sampler.read(), admission())).pipe(
        Effect.andThen(recordWorkFigures(slots)),
        Effect.andThen(prometheusExposition)
      ),
    }
  })
)
