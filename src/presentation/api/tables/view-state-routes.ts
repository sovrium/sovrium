/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Data, Effect, Exit, Schema } from 'effect'
import {
  forgetViewStateProgram,
  readViewStateProgram,
  storeViewStateProgram,
} from '@/application/use-cases/tables/view-state-programs'
import { parseJsonText } from '@/domain/kernel/format/json-text'
import {
  VIEW_STATE_MAX_BYTES,
  VIEW_STATE_MAX_KEY_LENGTH,
  viewStatePutRequestSchema,
  viewStateResponseSchema,
  type ViewState,
  type ViewStatePutRequest,
  type ViewStateResponse,
} from '@/domain/models/api/tables/view-state'
import { isGuestSession } from '@/domain/models/app/auth/guest-session'
import { requestSessionMark } from '@/presentation/api/middleware/session-mark'
import {
  badRequest,
  notFound,
  payloadTooLarge,
  unauthorized,
} from '@/presentation/api/runtime/auth-helpers'
import { getSessionContext } from '@/presentation/api/runtime/context-helpers'
import { readAtMost } from '@/presentation/api/runtime/request-body'
import { answerFailures, runHandlerEffect, shapedJson } from '@/presentation/api/runtime/run-effect'
import type { KeptViewState } from '@/application/ports/repositories/tables/view-state-repository'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { Context, Hono } from 'hono'

/**
 * A signed-in reader's kept grid arrangement.
 *
 *   - `GET    /api/view-state/{key}` — her arrangement of the grid, or 404
 *   - `PUT    /api/view-state/{key}` — store it, replacing the one kept before
 *   - `DELETE /api/view-state/{key}` — forget it (the grid's Reset view)
 *
 * `{key}` is `<page path>#<grid id>`, one URL-encoded path segment. Every route
 * needs a session (401 without one) and reads or writes only the caller's own
 * row: the key carries no user, so another reader's arrangement cannot be
 * named, and a key she keeps nothing under answers 404. A `PUT` stores only
 * under a key naming a grid or a filter bar of the app on a page she may open
 * (404 otherwise), refuses a body over 16 KiB with 413 before reading it, and
 * one outside the kept shape with 400, a grid member under a bar's key or a
 * `filter` under a grid's included. Every answer is `Cache-Control: private, no-store`.
 *
 * A page keeps a reader's view state only for the account it was drawn for: its
 * `PUT` and `DELETE` name the session mark the page was drawn under in
 * {@link DRAWN_FOR_HEADER}, and a mark that is not the caller's session's stores
 * or forgets nothing and answers 404, as for a key she keeps nothing under. A
 * page left open from a previous reader thus writes nothing into the next
 * reader's account. A request naming no mark is the caller's own, made outside
 * any page, and is judged on its session alone.
 *
 * `authMiddleware` is applied to `/api/view-state/*` in
 * `middleware/api-auth-guards.ts` when `app.auth` is configured, so
 * `getSessionContext` can resolve the caller.
 */

/** The router's own session reader: the one a page's `access` is judged on at render. */
export type ViewStateSessionReader = (headers: Headers) => Promise<SessionInfo | undefined>

/** The router's session reader did not answer. */
class ViewStateSessionReadError extends Data.TaggedError('ViewStateSessionReadError')<{
  readonly cause: unknown
}> {}

/**
 * The header a page's `PUT` and `DELETE` name the session mark it was drawn
 * under with (`session-mark.ts`); spelled again in the browser's
 * `islands/runtime/drawn-session-mark.ts`.
 */
export const DRAWN_FOR_HEADER = 'X-Sovrium-Drawn-For'

/** Whether the request names a page drawn for another session than the caller's. */
const drawnForAnother = (c: Context): boolean => {
  const drawnFor = c.req.header(DRAWN_FOR_HEADER)
  return drawnFor !== undefined && drawnFor !== requestSessionMark(c)
}

/** Decode a `PUT` body strictly: any other member, type or bound is refused. */
const decodePutBody = Schema.decodeUnknownExit(viewStatePutRequestSchema, {
  onExcessProperty: 'error',
})

/** The key the path names, or `undefined` past the longest a key may be. */
const keyOf = (c: Context): string | undefined => {
  const key = c.req.param('key')
  return key === undefined || key === '' || key.length > VIEW_STATE_MAX_KEY_LENGTH ? undefined : key
}

/** The signed-in caller's user id; a visitor, or a guest without an account, has none. */
const callerIdOf = (c: Context): string | undefined => {
  const session = getSessionContext(c)
  return session === undefined || isGuestSession(session.userId) ? undefined : session.userId
}

/** A kept arrangement as the routes answer it. */
const answerOf = (c: Context, kept: KeptViewState): Response => {
  // The state is the one a `PUT` stored after its strict decode; the schema checks it again.
  const answer: ViewStateResponse = {
    key: kept.key,
    state: kept.state as ViewState,
    updatedAt: kept.updatedAt.toISOString(),
  }
  return shapedJson(c, answer, viewStateResponseSchema)
}

/** Whether the declared length of the body passes the largest a `PUT` accepts. */
const declaresOversizedBody = (c: Context): boolean =>
  Number(c.req.header('content-length') ?? '0') > VIEW_STATE_MAX_BYTES

/**
 * The parts every route shares: no caching, a session, a key. `undefined` when
 * one of them answers first.
 */
const callerAndKey = (c: Context): { readonly userId: string; readonly key: string } | Response => {
  c.header('Cache-Control', 'private, no-store')
  const userId = callerIdOf(c)
  if (userId === undefined) return unauthorized(c)
  const key = keyOf(c)
  return key === undefined ? notFound(c) : { userId, key }
}

const handleRead = (c: Context) =>
  runHandlerEffect(
    c,
    answerFailures(
      c,
      Effect.gen(function* () {
        const caller = callerAndKey(c)
        if (caller instanceof Response) return caller
        const kept = yield* readViewStateProgram(caller)
        return kept === undefined ? notFound(c) : answerOf(c, kept)
      })
    )
  )

/**
 * The body as text, `undefined` once it passes the largest a `PUT` accepts. Its
 * bytes are counted as they arrive, so a body sent without a `Content-Length`
 * (chunked) is refused at 16 KiB, never held whole first.
 */
const readBody = (c: Context) =>
  // effect-promise: total -- a body the client stopped sending is caught here and read as an empty one.
  Effect.promise(() =>
    readAtMost(c.req.raw.body, VIEW_STATE_MAX_BYTES).catch(() => new Uint8Array(0))
  ).pipe(Effect.map((bytes) => (bytes === undefined ? undefined : new TextDecoder().decode(bytes))))

const handleStore = (c: Context, app: App, readSession: ViewStateSessionReader | undefined) =>
  runHandlerEffect(
    c,
    answerFailures(
      c,
      Effect.gen(function* () {
        const caller = callerAndKey(c)
        if (caller instanceof Response) return caller
        if (drawnForAnother(c)) return notFound(c)
        if (declaresOversizedBody(c)) return payloadTooLarge(c, 'The arrangement is too large')
        const text = yield* readBody(c)
        if (text === undefined) return payloadTooLarge(c, 'The arrangement is too large')
        // A body that is not JSON is refused as one outside the kept shape.
        const decoded = decodePutBody(parseJsonText(text))
        if (Exit.isFailure(decoded)) return badRequest(c, 'Invalid arrangement')
        const request: ViewStatePutRequest = decoded.value
        const kept = yield* storeViewStateProgram({
          ...caller,
          app,
          readSession:
            readSession === undefined
              ? Effect.undefined
              : Effect.tryPromise({
                  try: () => readSession(c.req.raw.headers),
                  catch: (cause) => new ViewStateSessionReadError({ cause }),
                }),
          state: request.state,
        })
        if (kept === 'not-found') return notFound(c)
        return kept === 'refused' ? badRequest(c, 'Invalid arrangement') : answerOf(c, kept)
      })
    )
  )

const handleForget = (c: Context) =>
  runHandlerEffect(
    c,
    answerFailures(
      c,
      Effect.gen(function* () {
        const caller = callerAndKey(c)
        if (caller instanceof Response) return caller
        if (drawnForAnother(c)) return notFound(c)
        const forgotten = yield* forgetViewStateProgram(caller)
        return forgotten ? c.body(null, 204) : notFound(c)
      })
    )
  )

/** Chain the kept-arrangement routes onto a Hono app. */
export function chainViewStateRoutes(
  honoApp: Hono,
  app: App,
  readSession: ViewStateSessionReader | undefined
): Hono {
  return honoApp
    .get('/api/view-state/:key', handleRead)
    .put('/api/view-state/:key', (c) => handleStore(c, app, readSession))
    .delete('/api/view-state/:key', handleForget)
}
