/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Every refusal the email relay can answer, and the budget of wrong tokens.
 *
 * The `404` is one body for every door that is not a live email relay with
 * this token: an automation the app does not declare, a webhook automation, a
 * disabled one, a missing bearer, a wrong one. Its bytes never differ, so a
 * caller learns nothing about which automations exist.
 *
 * Wrong tokens have a budget per client address (resolved as for every
 * request, `getRequestRateLimitKey`): {@link RELAY_REFUSAL_BUDGET} refused
 * relay requests a minute, counted on every relay path together, whatever
 * its name. Past it, a request that does not carry a valid token is answered
 * `429` with `Retry-After` instead of `404`, until the minute frees. A valid
 * token is never counted and never refused by it: a mail server sharing an
 * address with a guesser still delivers. Fixed, not configurable.
 */

import { ApiErrorCode } from '@/domain/models/api/error'
import { createSlidingWindowLimiter } from '@/infrastructure/process/sliding-window-limiter'
import { errorBody, notFound } from '@/presentation/api/runtime/auth-helpers'
import type { Context } from 'hono'

/** Refused relay requests one client address may make in a minute. */
export const RELAY_REFUSAL_BUDGET = { maxRequests: 20, windowMs: 60_000 } as const

type Limiter = ReturnType<typeof createSlidingWindowLimiter>

/** The refusal windows of one server's app: a server booted again starts fresh. */
const windows = new WeakMap<object, Limiter>()

const windowsOf = (scope: object): Limiter => {
  const existing = windows.get(scope)
  if (existing !== undefined) return existing
  const created = createSlidingWindowLimiter()
  windows.set(scope, created)
  return created
}

const keyOf = (address: string): string => `email-relay:${address}`

/** The seconds until `address` may be refused again, or `undefined` while its budget lasts. */
export const relayBudgetSpent = (scope: object, address: string): number | undefined => {
  const now = Date.now()
  const recent = windowsOf(scope).getRecent(keyOf(address), RELAY_REFUSAL_BUDGET.windowMs, now)
  if (recent.length < RELAY_REFUSAL_BUDGET.maxRequests) return undefined
  return Math.max(1, Math.ceil((Math.min(...recent) + RELAY_REFUSAL_BUDGET.windowMs - now) / 1000))
}

/** Count one refused relay request against `address`. */
export const recordRelayRefusal = (scope: object, address: string): void => {
  windowsOf(scope).record(keyOf(address), RELAY_REFUSAL_BUDGET)
}

/** The relay's one not-found: the same bytes for every door that is not a live relay. */
export const relayNotFound = (c: Context): Response => notFound(c, 'Not found')

/** Past the wrong-token budget: the same body on every relay path. */
export const relayGuessesExhausted = (c: Context, retryAfterSeconds: number): Response =>
  c.json(
    errorBody({
      error: 'rate_limited',
      message: 'Too many refused requests; try again later',
      code: ApiErrorCode.RATE_LIMITED,
    }),
    429,
    { 'Retry-After': String(retryAfterSeconds) }
  )

/** How long a paused automation asks the mail server to wait before it delivers again. */
export const PAUSED_RETRY_AFTER_SECONDS = 300

/** The automation is paused: the mail server keeps the message queued and delivers it again. */
export const relayPaused = (c: Context): Response =>
  c.json(
    errorBody({
      error: 'service_unavailable',
      message: 'This automation is paused; deliver the message again later',
      code: ApiErrorCode.SERVICE_UNAVAILABLE,
    }),
    503,
    { 'Retry-After': String(PAUSED_RETRY_AFTER_SECONDS) }
  )

/** The body is not labelled as a message. */
export const relayUnsupportedMediaType = (c: Context): Response =>
  c.json(
    errorBody({
      error: 'unsupported_media_type',
      message: 'Unsupported media type: send the message as message/rfc822',
      code: ApiErrorCode.UNSUPPORTED_MEDIA_TYPE,
    }),
    415
  )

/** The message is over the operator's `SOVRIUM_EMAIL_INBOUND_MAX_BYTES`. */
export const relayTooLarge = (c: Context): Response =>
  c.json(
    errorBody({
      error: 'payload_too_large',
      message: 'The message is larger than this automation accepts',
      code: ApiErrorCode.PAYLOAD_TOO_LARGE,
    }),
    413
  )

/** The bytes are not an email message. */
export const relayNotAMessage = (c: Context): Response =>
  c.json(
    errorBody({
      error: 'invalid_request',
      message: 'The body is not an email message',
      code: ApiErrorCode.BAD_REQUEST,
    }),
    400
  )
