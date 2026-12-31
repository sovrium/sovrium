/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `GET /api/analytics/events` — the query it takes and the read behind it.
 *
 * Kept beside `routes.ts` rather than in it so that file stays inside its line
 * budget; the handler itself stays there, behind the same admin gate as every
 * sibling report.
 *
 * Under the `audience-only` profile the endpoint lists custom events (`track`)
 * alone, without their visitor or session identifiers: an event read one by one
 * is not an aggregate, and only custom events are recorded on purpose by the
 * operator's own automations.
 */

import { Effect } from 'effect'
import { queryEvents } from '@/application/use-cases/analytics/query-events'
import {
  EXACT_MATCH_MAX_LENGTH,
  textParameterRefusal,
} from '@/domain/models/api/text-parameter-bounds'
import { analyticsRangeEnd } from '@/domain/models/app/analytics/analytics-range-service'
import { toEventsResponse } from '@/presentation/api/analytics/events-response'
import type { AnalyticsProfile } from '@/domain/models/app/analytics/analytics-profile-service'
import type { Context } from 'hono'

/** The one event type `audience-only` lists. */
const CUSTOM_EVENT_TYPE = 'track'

/**
 * Validate the limit/offset pair from /api/analytics/events.
 *
 * Returns either parsed numeric values or a tagged error indicating
 * which parameter failed validation. Defaults are applied when
 * query params are absent.
 */
function validatePagination(
  limitStr: string | undefined,
  offsetStr: string | undefined
):
  | { readonly _tag: 'ok'; readonly limit: number; readonly offset: number }
  | { readonly _tag: 'invalid'; readonly param: 'limit' | 'offset' } {
  const limit = limitStr ? Number.parseInt(limitStr, 10) : 50
  const offset = offsetStr ? Number.parseInt(offsetStr, 10) : 0

  if (Number.isNaN(limit) || limit < 1 || limit > 1000) {
    return { _tag: 'invalid', param: 'limit' }
  }
  if (Number.isNaN(offset) || offset < 0) {
    return { _tag: 'invalid', param: 'offset' }
  }
  return { _tag: 'ok', limit, offset }
}

/** The parsed query of a valid events read. */
interface EventsQuery {
  readonly _tag: 'ok'
  readonly limit: number
  readonly offset: number
  readonly eventType: string | undefined
  readonly eventName: string | undefined
  readonly from: Date | undefined
  readonly to: Date | undefined
}

/** The event type and name the events list matches exactly: each read from its text alone. */
const EXACT_MATCH_PARAMS = ['event_type', 'event_name'] as const

/** A query refused, naming the parameter, and the limit when it is over one. */
interface InvalidEventsQuery {
  readonly _tag: 'invalid'
  readonly param: 'limit' | 'offset' | (typeof EXACT_MATCH_PARAMS)[number]
  readonly message: string
}

/**
 * Parse and validate /api/analytics/events query parameters.
 *
 * Returns either the parsed parameters or a tagged error indicating
 * which parameter failed validation.
 */
export function parseEventsQuery(c: Context): EventsQuery | InvalidEventsQuery {
  const pagination = validatePagination(c.req.query('limit'), c.req.query('offset'))
  if (pagination._tag === 'invalid') {
    return { ...pagination, message: `Invalid ${pagination.param} parameter` }
  }
  const overBound = EXACT_MATCH_PARAMS.flatMap((param) => {
    const message = textParameterRefusal(param, c.req.query(param), EXACT_MATCH_MAX_LENGTH)
    return message === undefined ? [] : [{ _tag: 'invalid' as const, param, message }]
  })[0]
  if (overBound !== undefined) return overBound

  const fromStr = c.req.query('from')
  const toStr = c.req.query('to')

  return {
    _tag: 'ok',
    limit: pagination.limit,
    offset: pagination.offset,
    eventType: c.req.query('event_type') || undefined,
    eventName: c.req.query('event_name') || undefined,
    from: fromStr ? new Date(fromStr) : undefined,
    to: toStr ? analyticsRangeEnd(toStr, new Date()) : undefined,
  }
}

/**
 * Whether `profile` refuses the event type the request names: under
 * `audience-only`, any type other than custom events is answered as a resource
 * that is not there, whatever else the query says.
 */
export const refusesEventType = (c: Context, profile: AnalyticsProfile): boolean => {
  const eventType = c.req.query('event_type') || undefined
  return profile === 'audience-only' && eventType !== undefined && eventType !== CUSTOM_EVENT_TYPE
}

/**
 * The events read through the `queryEvents` use-case, shaped through the
 * endpoint's published contract. The use-case DECLARES `AnalyticsRepository`
 * in its `R`, discharged at the call site, which is the shape E1 asks for. A
 * page the response schema refuses fails like a failed read. Under `audience-only` the read is pinned to custom events, so the
 * page's `total` counts them alone, and their identifiers are withheld.
 */
export const readEvents = (appName: string, params: EventsQuery, profile: AnalyticsProfile) =>
  Effect.gen(function* () {
    const audienceOnly = profile === 'audience-only'
    const page = yield* queryEvents({
      appName,
      eventType: audienceOnly ? CUSTOM_EVENT_TYPE : params.eventType,
      eventName: params.eventName,
      limit: params.limit,
      offset: params.offset,
      from: params.from,
      to: params.to,
    })
    return yield* toEventsResponse(page, { withholdIdentifiers: audienceOnly })
  })
