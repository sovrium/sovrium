/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect, Layer } from 'effect'
import { MetricsExposition } from '@/application/ports/services/metrics-exposition'
import { ServerEnv } from '@/application/ports/services/server-env'
import { startEventLoopDelaySampler } from './event-loop-delay'
import { emitMetric } from './observability-runtime'
import { prometheusExposition } from './prometheus-exposition'
import { recordRuntimeFigures } from './runtime-metrics'
import { getTelemetryConfig } from './telemetry-config'

/** How often the runtime figures are refreshed for the OTLP push, which reads the registry on its own. */
const PUSH_REFRESH_MS = 5000

/**
 * Live `MetricsExposition`: the exposition of the process-wide metric registry,
 * the server's runtime figures (`runtime-metrics.ts`) recorded just before.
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
                emitMetric(recordRuntimeFigures(sampler.read()))
              }
            : undefined
        )
      ),
      (running) => Effect.sync(() => running.stop())
    )
    return {
      exposition: Effect.andThen(
        Effect.suspend(() => recordRuntimeFigures(sampler.read())),
        prometheusExposition
      ),
    }
  })
)
