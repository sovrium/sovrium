/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The guards every `/api/*` request passes before rate limiting and auth:
 * a request timeout, a body-size cap, and the two sliding windows — the
 * records one counted per signed-in user or per anonymous IP, the activity one
 * per IP.
 *
 * They are applied as one block at the head of the API chain, so they live in
 * one module rather than three — the ORDER they are applied in is the contract,
 * and it is stated where they are applied, in `api-auth-guards.ts`.
 */

import { HTTPException } from 'hono/http-exception'
import { isBatchedReadEnv } from '@/application/ports/services/batched-read-dispatch'
import { isGuestSession } from '@/domain/models/app/auth/guest-session'
import { MAX_TIMER_MS } from '@/domain/models/process-env/ai/speech'
import { bucketUploadTimeoutMs } from '@/domain/models/process-env/bucket-upload-timeout'
import { stopStatementsAtDeadline } from '@/infrastructure/logging/request-effect'
import {
  getActivityRateLimitRetryAfter,
  isActivityRateLimitExceeded,
  recordActivityRateLimitRequest,
} from '@/presentation/api/auth/activity-rate-limit'
import {
  getTablesRateLimitRetryAfter,
  isTablesRateLimitExceeded,
  recordTablesRateLimitRequest,
} from '@/presentation/api/auth/auth-route-utils'
import {
  admitTablesReadsReleasable,
  type TablesReadsVerdict,
} from '@/presentation/api/auth/tables-read-admission'
import { getRequestRateLimitKey } from '@/presentation/api/middleware/client-ip'
import { apiBodyLimit, apiBodyLimitBytes } from '@/presentation/api/middleware/request-body-limit'
import {
  apiTimeoutMs,
  ROUTE_DEADLINES,
  routeDeadlineOf,
} from '@/presentation/api/middleware/route-deadlines'
import { isBucketUploadRoute, uploadDeadline } from '@/presentation/api/middleware/upload-deadline'
import { redirectRefusedFormPost } from '@/presentation/api/runtime/form-flash'
import { joinedReadBusy, waitsOnAnotherRead } from '@/presentation/api/runtime/joined-read-busy'
import { rateLimitedResponse } from '@/presentation/api/runtime/rate-limit-response'
import { markAnswered } from '@/presentation/api/runtime/request-answered'
import { requestEnv } from '@/presentation/api/runtime/request-env'
import type { ProcessEnvShape } from '@/application/ports/services/process-env'
import type { ContextWithSession } from '@/presentation/api/middleware/auth'
import type { Context, Hono, MiddlewareHandler } from 'hono'

/**
 * Whether a `/api/tables/*` path is the realtime subscription endpoint.
 *
 * `GET /api/tables/:tableId/subscribe` (and the `/subscribe/sse` alias) is a
 * long-lived Server-Sent-Events / WebSocket subscription, NOT a CRUD record
 * read. It must be exempt from the records rate limiter: the browser
 * `EventSource` reconnects every time the bounded-lifetime stream closes, and
 * counting each reconnect against the records read budget
 * starves the page's own record reads — and, once the budget is exhausted, a
 * 429 to `EventSource` triggers an immediate reconnect, producing a
 * rate-limit feedback storm. A subscription endpoint is self-limiting (one
 * long connection), so skipping the burst limiter is correct.
 */
const isRealtimeSubscriptionPath = (path: string): boolean =>
  /^\/api\/tables\/[^/]+\/subscribe(\/sse)?$/.test(path)

/**
 * Who a `/api/tables*` request is counted against.
 *
 * A request signed in by a valid API key is counted by that key — a digest of
 * it, never the key itself — so each of a person's keys keeps a budget of its
 * own and a script spending one does not refuse their browser. That holds
 * whatever else the request carries: when an `x-api-key` is sent, the session
 * Better Auth resolves is the key's (its API-key hook answers before any
 * cookie is read), so a session cookie sent beside the key must not move the
 * key's requests onto the person's budgets.
 * Any other signed-in caller is counted by their user, so colleagues behind one
 * proxy address each keep a budget of their own and anonymous traffic from
 * that address cannot spend it; a caller who is not signed in is counted by IP
 * address, since nothing else tells two visitors apart. The three families are
 * prefixed so a user id can never spell an address. The key never leaves the
 * process — a refusal carries only `Retry-After` — so it discloses nothing
 * about which accounts exist.
 *
 * The session is the one `authMiddleware` attached ahead of this limiter; a
 * synthetic guest principal is anonymous.
 */
export const tablesRateLimitCallerKey = (
  c: Context,
  userId: string | undefined = (c as ContextWithSession).var.session?.userId
): string => {
  if (userId === undefined || isGuestSession(userId)) return `ip:${getRequestRateLimitKey(c)}`
  const apiKey = c.req.header('x-api-key') ?? ''
  if (apiKey === '') return `user:${userId}`
  const digest = new Bun.CryptoHasher('sha256').update(apiKey).digest('hex')
  return `key:${digest.slice(0, 32)}`
}

/**
 * Spend `reads` of the records read budget of the caller of `c` at once, for a
 * batch of reads (`POST /api/reads`): admitted, or the seconds until the batch
 * would fit, having spent nothing. Counted against the same
 * caller as each read's `GET` ({@link tablesRateLimitCallerKey}).
 */
export const admitBatchedReads = (c: Context, reads: number): TablesReadsVerdict =>
  admitTablesReadsReleasable(tablesRateLimitCallerKey(c), reads, requestEnv(c))

/**
 * {@link admitBatchedReads} for a request whose reader was resolved by the
 * page, not by `authMiddleware`: counted against `userId` (or the key she
 * signed in with), or against the address for a visitor (`undefined`). The
 * page data plan's planned reads spend this budget once, as a batch would.
 */
export const admitBatchedReadsAs = (
  c: Context,
  userId: string | undefined,
  reads: number
): TablesReadsVerdict =>
  admitTablesReadsReleasable(tablesRateLimitCallerKey(c, userId), reads, requestEnv(c))

/** A refused records request: a page form lands on a page, anything else gets the JSON 429. */
const tablesRefusal = async (c: Context, retryAfter: number): Promise<Response> =>
  (await redirectRefusedFormPost(c, retryAfter)) ?? rateLimitedResponse(c, retryAfter)

/**
 * A read model is a data read: the records API's own limit, keyed by the same
 * caller; a read a batch dispatched in process was counted with its batch.
 */
const applyReadModelRateLimit = (honoApp: Hono): Hono =>
  honoApp.use('/api/read-models/*', async (c, next) => {
    const callerKey = tablesRateLimitCallerKey(c)
    const env = requestEnv(c)
    const { method, path } = c.req
    if (isBatchedReadEnv(c.env)) {
      await next()
      return
    }
    if (isTablesRateLimitExceeded(method, path, callerKey, env)) {
      return tablesRefusal(c, getTablesRateLimitRetryAfter(method, path, callerKey, env))
    }
    recordTablesRateLimitRequest(method, path, callerKey, env)
    await next()
  })

/**
 * Apply rate limiting middleware for table API endpoints
 * Returns a Hono app with rate limiting middleware applied
 *
 * Keyed by {@link tablesRateLimitCallerKey}: the session must already be on
 * the context, so `api-auth-guards.ts` extracts it first.
 */

export const applyTablesRateLimitMiddleware = (honoApp: Hono): Hono => {
  return (
    applyReadModelRateLimit(honoApp)
      .use('/api/tables', async (c, next) => {
        const callerKey = tablesRateLimitCallerKey(c)
        const env = requestEnv(c)
        const { method } = c.req
        const path = '/api/tables'

        if (isTablesRateLimitExceeded(method, path, callerKey, env)) {
          return tablesRefusal(c, getTablesRateLimitRetryAfter(method, path, callerKey, env))
        }

        recordTablesRateLimitRequest(method, path, callerKey, env)

        await next()
      })
      .use('/api/tables/*', async (c, next) => {
        const callerKey = tablesRateLimitCallerKey(c)
        const env = requestEnv(c)
        const { method } = c.req
        const { path } = c.req

        // The realtime subscription endpoint is a long-lived stream, not a CRUD
        // read — exempt it from the records burst limiter (see helper doc). The
        // bare `/api/tables` also reaches this pattern, and the middleware above
        // has already counted it once.
        // A read a batch dispatched in process (`POST /api/reads`) was counted,
        // with every other read of its batch, before any of them ran.
        if (path === '/api/tables' || isRealtimeSubscriptionPath(path) || isBatchedReadEnv(c.env)) {
          await next()
          return
        }

        if (isTablesRateLimitExceeded(method, path, callerKey, env)) {
          return tablesRefusal(c, getTablesRateLimitRetryAfter(method, path, callerKey, env))
        }

        recordTablesRateLimitRequest(method, path, callerKey, env)

        await next()
      })
      // A database function's call is a data read: the records API's own limit.
      .use('/api/database-functions/*', async (c, next) => {
        const callerKey = tablesRateLimitCallerKey(c)
        const env = requestEnv(c)
        const { method, path } = c.req
        if (isTablesRateLimitExceeded(method, path, callerKey, env)) {
          return tablesRefusal(c, getTablesRateLimitRetryAfter(method, path, callerKey, env))
        }
        recordTablesRateLimitRequest(method, path, callerKey, env)
        await next()
      })
  )
}

/**
 * Apply rate limiting middleware for activity API endpoints
 * Returns a Hono app with rate limiting middleware applied
 */

export const applyActivityRateLimitMiddleware = (honoApp: Hono): Hono => {
  return honoApp
    .use('/api/activity', async (c, next) => {
      const ip = getRequestRateLimitKey(c)
      const env = requestEnv(c)
      const { method } = c.req
      const path = '/api/activity'

      if (isActivityRateLimitExceeded(method, path, ip, env)) {
        const retryAfter = getActivityRateLimitRetryAfter(method, path, ip, env)
        return rateLimitedResponse(c, retryAfter)
      }

      recordActivityRateLimitRequest(method, path, ip, env)

      await next()
    })
    .use('/api/activity/*', async (c, next) => {
      const ip = getRequestRateLimitKey(c)
      const env = requestEnv(c)
      const { method } = c.req
      const { path } = c.req

      if (isActivityRateLimitExceeded(method, path, ip, env)) {
        const retryAfter = getActivityRateLimitRetryAfter(method, path, ip, env)
        return rateLimitedResponse(c, retryAfter)
      }

      recordActivityRateLimitRequest(method, path, ip, env)

      await next()
    })
}

/**
 * Whether the listener's guard answers the request at the `/api/*` deadline in
 * the route's place. The listener hands the question in the app's env
 * (`claimApiDeadline`, `bun-listener.ts`); a request served without the
 * listener (in process) carries none, and the deadline is the route's.
 */
const guardClaimsDeadline = (c: Context): boolean => {
  const claim = (c.env as { readonly claimApiDeadline?: unknown } | undefined)?.claimApiDeadline
  return typeof claim === 'function' && (claim as () => unknown)() === true
}

/**
 * The `/api/*` deadline: `504` with a fresh exception per request (see below),
 * capped at what a timer can hold (past it the runtime fires the timer after
 * 1 ms, which would turn a generous deadline into none at all).
 *
 * A deadline due no earlier than the body ceiling (`API_TIMEOUT_MS` from the
 * request's arrival, held by the listener) asks the guard first when it falls
 * due: a body still arriving then is the ceiling's `503`, never this `504`,
 * whichever of the two timers the runtime ran first. The route then answers
 * nothing of its own: the guard has answered, logged and reported the request.
 */
const gatewayTimeout =
  (ms: number, bodyCeilingMs: number): MiddlewareHandler =>
  async (c, next) => {
    const asksGuard = ms >= bodyCeilingMs
    let timer: ReturnType<typeof setTimeout> | undefined
    const due = new Promise<'due'>((resolve) => {
      timer = setTimeout(() => resolve('due'), Math.min(ms, MAX_TIMER_MS))
    })
    try {
      const first = await Promise.race([next().then(() => 'answered' as const), due])
      if (first === 'answered') return undefined
      // Its reads stop in the database: the default statement timeout of a request.
      stopStatementsAtDeadline()
      // Answered in the handler's place: its writes still to commit roll back.
      if (asksGuard && guardClaimsDeadline(c)) {
        markAnswered(c, 503)
        return c.body(null, 503)
      }
      // Still waiting on another reader's computation of the same read: busy, not hers to time out.
      if (waitsOnAnotherRead(c)) {
        markAnswered(c, 503)
        return joinedReadBusy(c)
      }
      markAnswered(c, 504)
      throw new HTTPException(504, { message: 'Gateway Timeout' })
    } finally {
      clearTimeout(timer)
    }
  }

/**
 * Apply a global request timeout and a body-size guard to `/api/*`.
 *
 * - **Timeout** (`gatewayTimeout`): default 30 s, override via `API_TIMEOUT_MS`.
 *   A route listed in the route-deadline table (`route-deadlines.ts`) runs
 *   under its own ceiling instead, or none at all for a streaming response. An upload to a bucket is cut only
 *   after `API_TIMEOUT_MS` without a byte, or `BUCKET_UPLOAD_TIMEOUT_MS` in
 *   all (`upload-deadline.ts`).
 * - **Body limit** (`request-body-limit.ts`): default 1 MiB, override via
 *   `API_BODY_LIMIT_BYTES`, on every `/api/*` route, sign-in included. A route
 *   that takes a file declares it (`acceptsUploadBody`) and keeps the listener's
 *   upload-sized ceiling; the buckets, forms, attachment and import handlers
 *   enforce their own file limits on top of it, streaming.
 *
 * Mounted before auth/rate-limiting so oversized or slow requests are
 * rejected as early as possible.
 */

/**
 * The general `/api/*` deadline, for an engine route mounted outside `/api/*`
 * that should answer within it all the same (a form's password prompt posts).
 */
export const apiGatewayTimeout = (env: ProcessEnvShape) =>
  gatewayTimeout(apiTimeoutMs(env), apiTimeoutMs(env))

/**
 * Mount the deadlines and the body limit on `honoApp`, each read from `env`,
 * the server's environment as its composition root hands it.
 */
export const applyRequestGuards = (honoApp: Hono, env: ProcessEnvShape): Hono => {
  const timeoutMs = apiTimeoutMs(env)
  const bodyLimitBytes = apiBodyLimitBytes(env)

  // Every timeout is built by `gatewayTimeout`, which raises a FRESH exception
  // per request rather than `hono/timeout`'s default one. That default is a
  // module-level singleton `hono/timeout` constructs once at import time, which
  // broke error reporting twice over: its `.stack` is frozen to the CLI's boot
  // import graph (so a timeout report named `cli/index.ts`, a frame with nothing
  // to do with the failed request — in the compiled binary it resolved to the
  // HELP_TEXT line), and its object identity is shared by every timeout for the
  // process lifetime (so the reporter's identity guard muted all but the first).
  // Building a fresh exception per timeout gives each one a request-scoped stack
  // and a distinct identity.
  const defaultTimeout = gatewayTimeout(timeoutMs, timeoutMs)
  const routeTimeouts = ROUTE_DEADLINES.map((row) => {
    const ceiling = row.apiCeilingMs(timeoutMs, env)
    return {
      row,
      middleware: ceiling === undefined ? undefined : gatewayTimeout(ceiling, timeoutMs),
    }
  })
  const uploadTimeout = uploadDeadline(timeoutMs, bucketUploadTimeoutMs(env))

  return honoApp
    .use('/api/*', async (c, next) => {
      if (isBucketUploadRoute(c.req.method, c.req.path)) return uploadTimeout(c, next)
      const row = routeDeadlineOf(c.req.method, c.req.path)
      const route = routeTimeouts.find((candidate) => candidate.row === row)
      if (route === undefined) return defaultTimeout(c, next)
      return route.middleware === undefined ? next() : route.middleware(c, next)
    })
    .use('/api/*', apiBodyLimit(bodyLimitBytes))
}
