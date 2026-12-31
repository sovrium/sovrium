/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { APIError, createAuthMiddleware, getSessionFromCtx } from 'better-auth/api'
import { createSlidingWindowLimiter } from '@/infrastructure/process/sliding-window-limiter'
import type { BetterAuthPlugin } from 'better-auth'

/**
 * Registrations without a session, composed only while the operator opens
 * them (`SOVRIUM_OAUTH_ANONYMOUS_CLIENT_REGISTRATION=true`).
 *
 * Whether the caller has a session is asked with `getSessionFromCtx`, the very
 * call the provider's registration endpoint makes to decide the same thing, so
 * the two never disagree. Nothing the client sends decides it. For a caller
 * without one:
 *
 * - the registration spends one budget for the whole server,
 *   {@link ANONYMOUS_REGISTRATIONS_PER_WINDOW} stored clients per rate-limit
 *   window, beside the per-address budget (which counts every request); past
 *   it the request is refused `429` before the provider runs, so nothing is
 *   stored. A signed-in caller is not counted;
 * - only a registration that stores a client keeps its unit. The unit is
 *   RESERVED on entry, before the provider runs, and released once the
 *   request ends without the client row having been created (a malformed
 *   body, a refused redirect address). Reserving first, rather than counting
 *   after, keeps the budget exact under concurrency: a burst of simultaneous
 *   well-formed registrations can never store more than the ceiling, because
 *   each one held its unit before it could store anything. The price is that
 *   requests still in flight hold units for their few milliseconds, so a
 *   burst of junk can delay a well-formed request, never spend the window;
 * - the client row it writes is marked `registeredAnonymously`, the one mark
 *   the expired-row sweep deletes by (`auth-expired-rows-sweep.ts`). A client
 *   an administrator or an automation registered, the resource server's own
 *   client and every row older than the mark carry none and are never swept.
 *
 * The budget lives in this plugin's closure: one per auth instance, so one per
 * server, gone with it.
 */

/** Anonymous registrations the whole server accepts per rate-limit window. */
export const ANONYMOUS_REGISTRATIONS_PER_WINDOW = 60

/** The provider's model name for an OAuth client row. */
const CLIENT_MODEL = 'oauthClient'

/** The `create` input of an adapter call, with the client row marked when it writes one. */
const markedCreate = (input: unknown): unknown => {
  if (input === null || typeof input !== 'object') return input
  const { model, data } = input as { readonly model?: unknown; readonly data?: unknown }
  if (model !== CLIENT_MODEL || data === null || typeof data !== 'object') return input
  return { ...input, data: { ...data, registeredAnonymously: true } }
}

/** Whether `input` is an adapter `create` of a client row. */
const createsClient = (input: unknown): boolean =>
  input !== null &&
  typeof input === 'object' &&
  (input as { readonly model?: unknown }).model === CLIENT_MODEL

/** Calls `onClientStored` once `result` settles, when the create it answers stored a client. */
const noticeStored = (input: unknown, result: unknown, onClientStored: () => void): unknown => {
  if (!createsClient(input)) return result
  return Promise.resolve(result).then((stored) => {
    onClientStored()
    return stored
  })
}

/**
 * `adapter`, marking every client row it creates; a transaction's adapter
 * alike. `onClientStored` is told each time a client row was written.
 */
export const adapterMarkingAnonymous = <A extends object>(
  adapter: A,
  onClientStored: () => void = () => undefined
): A =>
  new Proxy(adapter, {
    get(target, property, receiver) {
      const value: unknown = Reflect.get(target, property, receiver)
      if (typeof value !== 'function') return value
      const method = value as (...args: ReadonlyArray<unknown>) => unknown
      if (property === 'create') {
        return (input: unknown, ...rest: ReadonlyArray<unknown>) =>
          noticeStored(input, method.apply(target, [markedCreate(input), ...rest]), onClientStored)
      }
      if (property === 'transaction') {
        return (callback: (trx: object) => unknown, ...rest: ReadonlyArray<unknown>) =>
          method.apply(target, [
            (trx: object) => callback(adapterMarkingAnonymous(trx, onClientStored)),
            ...rest,
          ])
      }
      return method.bind(target)
    },
  })

/** One request's reserved unit of the server budget: when it was taken, and whether it was used. */
interface Reservation {
  readonly at: number
  stored: boolean
}

const SERVER_KEY = 'server'

const REGISTER_PATH = '/oauth2/register'

/** The server budget, and the unit each anonymous registration in flight holds of it. */
interface Budget {
  readonly limiter: ReturnType<typeof createSlidingWindowLimiter>
  // Keyed by the request's own auth context, which the before hook, the
  // provider and the after hook share; gone with the request.
  readonly reservations: WeakMap<object, Reservation>
  readonly windowMs: () => number
}

/** Before the provider runs: reserve a unit for a caller without a session, or refuse `429`. */
const reserveUnit = (budget: Budget) =>
  createAuthMiddleware(async (ctx) => {
    if ((await getSessionFromCtx(ctx)) !== null) return
    const at = Date.now()
    const decision = budget.limiter.consume(
      SERVER_KEY,
      { windowMs: budget.windowMs(), maxRequests: ANONYMOUS_REGISTRATIONS_PER_WINDOW },
      at
    )
    if (decision.limited) {
      throw new APIError(
        'TOO_MANY_REQUESTS',
        {
          success: false,
          message: 'Too many requests. Please try again later.',
          code: 'RATE_LIMITED',
        },
        { 'Retry-After': String(decision.retryAfter) }
      )
    }
    const reservation: Reservation = { at, stored: false }
    budget.reservations.set(ctx.context, reservation)
    // Only this request's context is touched: the shared adapter is not.
    ctx.context.adapter = adapterMarkingAnonymous(ctx.context.adapter, () => {
      reservation.stored = true
    })
  })

/** After the provider answered: a registration that stored no client hands its unit back. */
const settleUnit = (budget: Budget) =>
  createAuthMiddleware(async (ctx) => {
    const reservation = budget.reservations.get(ctx.context)
    if (reservation === undefined) return
    budget.reservations.delete(ctx.context)
    if (!reservation.stored) budget.limiter.release(SERVER_KEY, reservation.at, 1)
  })

/** The plugin applying the rule above; `windowMs` is read per request (`RATE_LIMIT_WINDOW_SECONDS`). */
export const buildOauthAnonymousRegistrationPlugin = (windowMs: () => number): BetterAuthPlugin => {
  const budget: Budget = {
    limiter: createSlidingWindowLimiter(),
    reservations: new WeakMap(),
    windowMs,
  }
  return {
    id: 'sovrium-oauth-anonymous-registration',
    schema: {
      oauthClient: {
        fields: {
          registeredAnonymously: { type: 'boolean', required: false, input: false },
        },
      },
    },
    hooks: {
      before: [{ matcher: (ctx) => ctx.path === REGISTER_PATH, handler: reserveUnit(budget) }],
      after: [{ matcher: (ctx) => ctx.path === REGISTER_PATH, handler: settleUnit(budget) }],
    },
  }
}
