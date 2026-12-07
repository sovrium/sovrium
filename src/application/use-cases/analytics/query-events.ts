/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The raw-event reads of the analytics API: one page of stored events
 * (`GET /api/analytics/events`), and the split of an event across the targets
 * it was sent to (`GET /api/analytics/targets`). Who may ask, and which
 * population a profile pins, is the route's to decide before these run.
 */

import { Effect } from 'effect'
import {
  AnalyticsRepository,
  type AnalyticsQueryParams,
  type ListEventsParams,
} from '@/application/ports/repositories/analytics/analytics-repository'

/** One page of the events `params` selects, with its pagination. */
export const queryEvents = Effect.fn('analytics.query-events')(function* (
  params: ListEventsParams
) {
  const repo = yield* AnalyticsRepository
  return yield* repo.listEvents(params)
})

/** How the events `params` selects split across the targets each was sent to. */
export const queryTargets = Effect.fn('analytics.query-targets')(function* (
  params: AnalyticsQueryParams
) {
  const repo = yield* AnalyticsRepository
  return yield* repo.getTargets(params)
})
