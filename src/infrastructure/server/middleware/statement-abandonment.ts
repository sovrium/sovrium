/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Hono middleware that opens the request's statement scope
 * (`@/infrastructure/database/sql/statement-abandonment`) around everything
 * downstream, so a read whose reader left stops in the database.
 *
 * A read request (`GET`, `HEAD` and the batched reads of `POST /api/reads`
 * on the API, a page load off it) is stopped when its client closes the
 * connection: the runtime aborts the request's own signal then. Any other
 * request keeps its statements: a write already started always completes, and
 * so does every statement of a request after its first write (a page whose
 * session lookup refreshed the session). The request's deadline stops the
 * statements too, unless `DATABASE_STATEMENT_TIMEOUT_MS` is set, which the
 * database applies instead: the `/api/*` deadline (`request-guards.ts`). The
 * listener's idle guard (`request-idle-guard.ts`), once it has answered `503`
 * in the handler's place, stops them whatever that variable says: nobody will
 * receive them. It bounds a page load and a body-less read long before the
 * `/api/*` deadline would.
 *
 * A request served in process for another one (a read of `POST /api/reads`,
 * a page's own reads) opens its scope under that request's, and is abandoned
 * with it (`openStatementScope`).
 *
 * Mounted in the guard chain beside the query-count and catalog boxes, for the
 * same reason: the scope must wrap every statement of the request.
 */

import { isImportCheck } from '@/domain/models/app/tables/import-check-service'
import { statementTimeoutOf } from '@/domain/models/process-env/database/statement-timeout'
import { pageReadWaitOrDefaultMs } from '@/domain/models/process-env/page-read-wait'
import { resolveRequestIdleTimeoutSeconds } from '@/domain/models/process-env/server-lifecycle'
import {
  closeStatementScope,
  currentStatementScope,
  openStatementScope,
  runInStatementScope,
  servedScope,
  stopStatements,
  stopStatementsAtDeadline as stopScopeAtDeadline,
} from '@/infrastructure/database/sql/statement-abandonment'
import { isPageLoad } from '@/infrastructure/server/admission-classes'
import { isApiPath } from '@/infrastructure/server/api-error-envelope'
import { idleCutOf, requestArrivedAtOf } from '@/infrastructure/server/request-phase-owners'
import type { ProcessEnvShape } from '@/application/ports/services/process-env'
import type { Context, MiddlewareHandler } from 'hono'

/** The door of the batched reads, a read sent as a `POST`. */
const BATCHED_READS_PATH = '/api/reads'

/** Whether `c` is a read of the API: what its reader leaving stops. */
export const isApiReadRequest = (c: Context): boolean => {
  const { method, path } = c.req
  if (!isApiPath(path)) return false
  if (method === 'GET' || method === 'HEAD' || isImportCheck(method, path)) return true
  return method === 'POST' && path === BATCHED_READS_PATH
}

/** Whether `c` is a read request: a read of the API, or a page load off it. */
const isReadRequest = (c: Context): boolean =>
  isApiReadRequest(c) || isPageLoad(c.req.method, c.req.path)

/**
 * Whether nobody waits for the answer of each request being served: aborted
 * when its reader left, or when the listener's idle guard answered in its
 * handler's place. Kept per request scope, never past it.
 */
const answersGone = new WeakMap<object, AbortSignal>()

/**
 * When each page load being served stops waiting for its reads (`Date.now()`
 * time): its arrival plus the page's wait (`page-read-wait.ts`). Kept per
 * request scope, never past it; its signal is made once, when first asked.
 */
const pageWaits = new WeakMap<object, { readonly due: number; signal?: AbortSignal }>()

/**
 * Aborted once the page load of `state` stops waiting for its reads (already,
 * for a page admitted after its wait was over); `undefined` for any other request.
 */
const waitEndsOf = (state: object): AbortSignal | undefined => {
  const wait = pageWaits.get(state)
  if (wait === undefined) return undefined
  const left = wait.due - Date.now()
  wait.signal ??= left > 0 ? AbortSignal.timeout(left) : AbortSignal.abort('waited')
  return wait.signal
}

/** Call `act` once `signal` aborts (at once if it has); the returned function stops listening. */
const onAbort = (signal: AbortSignal | undefined, act: () => void): (() => void) => {
  if (signal === undefined) return () => undefined
  if (signal.aborted) {
    act()
    return () => undefined
  }
  signal.addEventListener('abort', act, { once: true })
  return () => signal.removeEventListener('abort', act)
}

/** Build the statement-scope middleware for a server running under `env`. */
export const statementAbandonmentMiddleware = (env: ProcessEnvShape): MiddlewareHandler => {
  const deadlineStops = statementTimeoutOf(env).by === 'request-deadline'
  const pageWaitMs = pageReadWaitOrDefaultMs(resolveRequestIdleTimeoutSeconds(env))
  return async (c, next) => {
    const scope = openStatementScope({ readRequest: isReadRequest(c), deadlineStops })
    if (isPageLoad(c.req.method, c.req.path))
      pageWaits.set(scope, { due: (requestArrivedAtOf(c) ?? Date.now()) + pageWaitMs })
    const cut = idleCutOf(c)
    answersGone.set(
      scope,
      cut === undefined ? c.req.raw.signal : AbortSignal.any([c.req.raw.signal, cut])
    )
    // The guard's 503 ends the request: its reads stop, whatever statement timeout applies.
    const stops = [
      onAbort(c.req.raw.signal, () => stopStatements(scope, 'left')),
      onAbort(cut, () => stopStatements(scope, 'deadline', true)),
    ]
    try {
      await runInStatementScope(scope, () => next())
    } finally {
      // A connection closed once the answer is out stops nothing of this request.
      stops.forEach((stop) => stop())
      closeStatementScope(scope)
    }
  }
}

/** What a page draw reads of the request being served ({@link servedRequest}). */
export interface ServedRequest {
  /**
   * Aborted once nobody waits for its answer (its reader left, or the idle
   * guard answered in its place), whatever it wrote.
   */
  readonly gone: AbortSignal | undefined
  /**
   * Aborted when its statements were stopped before any of its writes went
   * out: what the reads it makes in process follow.
   */
  readonly abandoned: AbortSignal
  /**
   * Its reader left once its answer was out, while the answer still streams:
   * its reads stop as if she had left before (a page sent in parts whose
   * stream the reader closed).
   */
  readonly left: () => void
  /**
   * Aborted once a page load stops waiting for its reads and answers with what
   * it has (`page-read-wait.ts`); `undefined` for any other request.
   */
  readonly waitEnds: AbortSignal | undefined
  /** When ({@link Date.now} time) {@link ServedRequest.waitEnds} aborts; `undefined` for any other request. */
  readonly waitDue: number | undefined
  /**
   * Run `body` as this request's own work, under its statement scope, from
   * wherever it is resumed (a computation it waited on, settled by another).
   */
  readonly within: <A>(body: () => A) => A
}

/** The request being served, as its page draw reads it; `undefined` outside a request. */
export const servedRequest = (): ServedRequest | undefined => {
  const state = servedScope()
  const scope = currentStatementScope()
  if (state === undefined || scope === undefined) return undefined
  return {
    gone: answersGone.get(state),
    abandoned: scope.abandoned,
    left: () => stopStatements(state, 'left'),
    waitEnds: waitEndsOf(state),
    waitDue: pageWaits.get(state)?.due,
    within: (body) => runInStatementScope(state, body),
  }
}

/**
 * Stop the reads of the request being served because its deadline answered
 * it: called by the `/api/*` deadline (`request-guards.ts`). Nothing happens
 * when `DATABASE_STATEMENT_TIMEOUT_MS` is set: the database bounds them.
 */
export const stopStatementsAtDeadline = (): void => stopScopeAtDeadline()

/**
 * Whether the reader of the request being served left and its program was
 * interrupted for it: its answer is sent to nobody, so nothing is logged or
 * reported for it.
 */
export const readerLeft = (): boolean => currentStatementScope()?.interrupt.aborted === true
