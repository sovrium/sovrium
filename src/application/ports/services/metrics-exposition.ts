/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context, Effect } from 'effect'

/** What the scrape route reads: the exposition. Its token is in `ServerEnv`. */
export interface MetricsExpositionShape {
  /** The current exposition, in the Prometheus text format 0.0.4. */
  readonly exposition: Effect.Effect<string>
}

/** Outside a server runtime: nothing to expose. */
const nothingExposed = (): MetricsExpositionShape => ({ exposition: Effect.succeed('') })

/**
 * MetricsExposition — the server's metric instruments, as a Prometheus
 * scraper reads them.
 *
 * The values live in the telemetry infrastructure (the process-wide metric
 * registry the OTLP push reads too); a port keeps the scrape route on the
 * presentation side of the layer line while it reads them.
 *
 * A `Context.Reference`, like `ServerEnv`: the server runtime provides the
 * live reading, and a program run outside one reads an empty exposition.
 */
export const MetricsExposition = Context.Reference<MetricsExpositionShape>(
  'sovrium/MetricsExposition',
  { defaultValue: nothingExposed }
)
