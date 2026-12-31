/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { LocalAiProbe } from '@/application/ports/services/local-ai-probe'

/**
 * Whether the local model server at `baseUrl` answers now: a fresh probe,
 * for a report that must not read a remembered answer. Unreachable is `false`,
 * never a failure.
 */
export const probeLocalAi = (
  baseUrl: string | undefined
): Effect.Effect<boolean, never, LocalAiProbe> =>
  Effect.service(LocalAiProbe).pipe(
    Effect.flatMap((probe) => probe.isReachable(baseUrl)),
    Effect.withSpan('ai.probe-local-ai')
  )

/**
 * Whether the local model server at `baseUrl` answers, remembered for a short
 * while: for a panel read on every request, where a burst shares one probe.
 */
export const readLocalAiReachability = (
  baseUrl: string | undefined
): Effect.Effect<boolean, never, LocalAiProbe> =>
  Effect.service(LocalAiProbe).pipe(
    Effect.flatMap((probe) => probe.isReachableRecently(baseUrl)),
    Effect.withSpan('ai.read-local-ai-reachability')
  )
