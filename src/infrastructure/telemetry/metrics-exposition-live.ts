/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Layer } from 'effect'
import { MetricsExposition } from '@/application/ports/services/metrics-exposition'
import { prometheusExposition } from './prometheus-exposition'

/** Live `MetricsExposition`: the exposition of the process-wide metric registry. */
export const MetricsExpositionLive: Layer.Layer<never> = Layer.succeed(MetricsExposition, {
  exposition: prometheusExposition,
})
