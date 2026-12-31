/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The last-resort answers `createHonoApp` attaches after every route: the
 * not-found handler and the error boundary.
 *
 * Kept apart from `compose-hono-app.ts` so the composition root reads as its
 * phases. This file may not import presentation — only `compose-hono-app.ts`
 * may — so the canonical API 404 body arrives as a parameter from the root.
 */

import { getCookie } from 'hono/cookie'
import { HTTPException } from 'hono/http-exception'
import { isAnsweredRollback } from '@/domain/errors/answered-before-commit-error'
import { isReleasedBodyFailure } from '@/domain/errors/request-body-released-error'
import { requestedPath } from '@/domain/kernel/url/requested-path'
import {
  LANGUAGE_PREFERENCE_COOKIE,
  requestLanguage,
} from '@/domain/models/app/languages/language-detection'
import { internalErrorLogSuffix } from '@/infrastructure/logging/internal-error-report'
import { logError } from '@/infrastructure/logging/logger'
import { reportRequestFailure } from '@/infrastructure/logging/request-failure-report'
import { loggedRequestPath } from '@/infrastructure/logging/request-log-path'
import {
  apiErrorCodeForStatus,
  apiErrorMessage,
  isApiPath,
} from '@/infrastructure/server/api-error-envelope'
import { readerLeft } from '@/infrastructure/server/middleware/statement-abandonment'
import type { HonoAppConfig } from '@/application/ports/contracts/hono-app-config'
import type { App } from '@/domain/models/app'
import type { ApiNotFoundBody } from '@/infrastructure/server/app-guard-chain'
import type { Hono, Context as HonoContext } from 'hono'

/** Everything {@link attachErrorBoundary} reads, supplied by `createHonoApp`. */
export interface ErrorBoundaryInputs {
  readonly app: App
  readonly renderNotFoundPage: HonoAppConfig['renderNotFoundPage']
  readonly renderErrorPage: HonoAppConfig['renderErrorPage']
  readonly notFoundBody: ApiNotFoundBody
}

/**
 * The value a handler actually threw.
 *
 * Hono hands `onError` an `Error` whatever was thrown: a thrown value that is
 * not an `Error` (a tagged failure object, a string) arrives wrapped in a plain
 * `Error` whose `cause` is that value. The failure's classifiers (operator
 * actionable or not, its class and stack in the kept report) read the thrown
 * object itself, so an object is unwrapped; a thrown primitive keeps its
 * wrapper, whose message and stack say more than the bare value. A plain
 * `Error` raised with no message and an object `cause` reads the same as the
 * wrapper and is unwrapped too: its cause is the only part that names anything.
 */
export const thrownValueOf = (error: Error): unknown => {
  const { cause } = error
  const isHonoWrapper =
    Object.getPrototypeOf(error) === Error.prototype &&
    error.message === '' &&
    typeof cause === 'object' &&
    cause !== null &&
    !(cause instanceof Error)
  return isHonoWrapper ? cause : error
}

/** The request id the `hono/request-id` middleware set, if it ran. */
const requestIdOf = (id: unknown): string | undefined => (typeof id === 'string' ? id : undefined)

/**
 * Content negotiation by ROUTE FAMILY, not by `Accept` header: `/api/*` is
 * a machine surface and must always answer with the canonical error
 * envelope every other 4xx/5xx uses, so one client-side decoder covers
 * every failure.
 */
const apiErrorAnswer =
  (notFoundBody: ApiNotFoundBody) =>
  (
    c: HonoContext,
    error: Error,
    status: HTTPException['status'],
    internalRequestId: string | undefined
  ): Response => {
    if (status === 404) return c.json(notFoundBody(apiErrorMessage(error, status)), 404)
    return c.json(
      {
        success: false,
        message: apiErrorMessage(error, status),
        code: apiErrorCodeForStatus(status),
        ...(internalRequestId === undefined ? {} : { requestId: internalRequestId }),
      },
      status
    )
  }

/**
 * The language a last-resort page is written in: its address's, else the choice
 * this browser remembers, else the browser's own. The reader's account is not
 * asked: reading it may be what failed. The answer says which headers it was
 * chosen from, so a shared cache never hands one reader's language to another.
 */
const lastResortLanguage = (c: HonoContext, app: App): string | undefined => {
  if (app.languages === undefined) return undefined
  c.header('Vary', 'Cookie, Accept-Language', { append: true })
  return requestLanguage(app, {
    path: c.req.path,
    preferred: getCookie(c, LANGUAGE_PREFERENCE_COOKIE),
    acceptLanguage: c.req.header('Accept-Language'),
  })
}

/** Attach the not-found handler and the error boundary to the routed app. */
export const attachErrorBoundary = (
  honoWithRoutes: Readonly<Hono>,
  inputs: ErrorBoundaryInputs
): Readonly<Hono> => {
  const { app, renderNotFoundPage, renderErrorPage, notFoundBody } = inputs
  return (
    honoWithRoutes
      // An `/api/*` path no route matches answers the one 404 body every API
      // road answers, as JSON — never the HTML page a browser gets.
      .notFound(async (c) =>
        isApiPath(c.req.path)
          ? c.json(notFoundBody(), 404)
          : c.html(
              await renderNotFoundPage(app, lastResortLanguage(c, app), requestedPath(c.req.url)),
              404
            )
      )
      .onError(async (error, c) => {
        // A read whose reader left, its program interrupted: the answer reaches nobody.
        if (readerLeft()) return new Response(null, { status: 499 })
        // A body let go once its request was decided: the caller has its answer
        // (the cut, logged and reported once), and this one is never sent.
        if (isReleasedBodyFailure(error)) return c.body(null, 503)
        // A write stopped because a deadline answered in its place: logged once where it stopped.
        if (isAnsweredRollback(error)) return c.body(null, 504)
        const thrown = thrownValueOf(error)
        reportRequestFailure(c.req.raw, thrown)

        // An `HTTPException` carries its OWN status (and, when the raiser supplied
        // one, its own response). Honour it — this handler REPLACES Hono's default
        // `.onError`, which does exactly that via `if ('getResponse' in err)`.
        // Losing it collapses `hono/timeout`'s `HTTPException(504)` into a
        // hard-coded 500.
        const status = error instanceof HTTPException ? error.status : 500
        // A 500's request id goes to the caller, and the operator's log line
        // names the id and either the fix (a failure the operator can fix) or
        // the signature and `sovrium report --request-id` — never an issue address.
        const internalRequestId = status === 500 ? requestIdOf(c.get('requestId')) : undefined
        const kept = internalErrorLogSuffix(thrown, internalRequestId)
        logError(
          `[server] ${c.req.method} ${loggedRequestPath(c.req.raw, c.req.path)} → ${status}${kept}`,
          thrown
        )

        // Page routes keep the human-facing rendered error page.
        if (isApiPath(c.req.path)) {
          return apiErrorAnswer(notFoundBody)(c, error, status, internalRequestId)
        }

        // Non-API: an explicitly-bodied `HTTPException` wins (the raiser chose
        // that response); anything else renders the error page.
        if (error instanceof HTTPException && error.res !== undefined) {
          return error.getResponse()
        }
        return c.html(
          await renderErrorPage(app, lastResortLanguage(c, app), internalRequestId),
          status
        )
      })
  )
}
