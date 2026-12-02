/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The OAuth2 authorization-code endpoints for `app.connections[]`.
 *
 *   GET    /api/connections/:name/authorize   → 302 to the provider's /authorize
 *   POST   /api/connections/:name/authorize   → a credential request link's button (`credential-request-handlers.ts`)
 *   GET    /api/connections/:name/callback    → exchange the code, store the token
 *   POST   /api/connections/:name/credential-requests → a link for someone outside the team
 *   GET    /api/connections/:name/status      → the caller's credential, or the shared one
 *   GET    /api/connections/:name/users       → see `users-handler.ts`
 *   GET    /api/connections/:name/gif-search  → see `gif-handlers.ts` (and `/gifs/:id`)
 *   DELETE /api/connections/:name/disconnect  → drop this caller's credential
 *
 * ─── WHAT THIS FILE IS ──────────────────────────────────────────────────────
 *
 * The HTTP half of the flow: session guards, the gate on an `app`-scoped
 * connection (`app-scope-gate.ts`), reading `code`/`state` off the query string, the `$env.` prop
 * resolution and the token exchange itself, and turning each outcome into an
 * RFC 6749-shaped envelope from `error-envelopes.ts`.
 *
 * What it stores lives in `@/application/use-cases/connections`: the state round
 * trip, the lazy `system.connections` upsert, the scope-dependent token write,
 * the status read and the disconnect. Those programs declare the repositories
 * and the state store they need and no status codes at all, so the automation
 * runtime reaches the same writes when it refreshes a credential.
 *
 * ─── TWO CHECKS THAT LOOK REDUNDANT AND ARE NOT ─────────────────────────────
 *
 * `requireAuthCodeFields` runs at BOTH the authorize and the callback boundary.
 * The prop schema marks `authorizationUrl`, `tokenUrl` and `redirectUri`
 * optional because the `clientCredentials` grant needs only `tokenUrl` (REC-3 in
 * `oauth2-props.ts`), so each entry point has to establish them for itself
 * rather than trusting the other to have run.
 *
 * The callback additionally binds the `state` to the session that started the
 * flow, judged before the state is redeemed. That is defence in depth against
 * CSRF and session fixation: a leaked state value cannot be redeemed by a
 * different signed-in user, and the comparison has to happen here because the
 * application layer cannot see which session presented the code. A consent
 * opened from a credential request's link is bound instead to that request and
 * to the browser that pressed the link's button, and completes with or without
 * a session (`credential-link-callback.ts`).
 */

import { Effect } from 'effect'
import {
  effectiveScope,
  findConnection,
  type ConnectionDef,
} from '@/application/use-cases/connections/connection-definition'
import {
  deriveConnectionState,
  disconnectConnection,
  readConnectionStatus,
} from '@/application/use-cases/connections/connection-tokens'
import {
  connectionCallbackResponseSchema,
  connectionDisconnectResponseSchema,
  connectionStatusResponseSchema,
} from '@/domain/models/api/connections'
import { logError } from '@/infrastructure/logging/logger'
import { requireSession, notFound } from '@/presentation/api/runtime/auth-helpers'
import { answerFailures, runHandlerEffect, shapedJson } from '@/presentation/api/runtime/run-effect'
import { gateAppScope } from './app-scope-gate'
import { completeAuthorization, resolveCallbackContext } from './callback-completion'
import { clientCredentialsStatus, usesClientCredentials } from './client-credentials-status'
import { startConsent } from './consent-start'
import { completeCredentialLinkCallback } from './credential-link-callback'
import {
  handleAskCredentialRequest,
  openCredentialRequest,
  pressCredentialRequest,
} from './credential-request-handlers'
import { connectionError } from './error-envelopes'
import { handleGifMedia, handleGifSearch } from './gif-handlers'
import { type OAuth2Props } from './oauth2-props'
import { handleListUsers } from './users-handler'
import type { App } from '@/domain/models/app'
import type { Context, Hono } from 'hono'

const isOAuth2 = (conn: ConnectionDef): conn is ConnectionDef & { props: OAuth2Props } =>
  conn.type === 'oauth2'

function handleAuthorize(c: Context, app: App): Promise<Response> {
  return runHandlerEffect(
    c,
    answerFailures(
      c,
      Effect.gen(function* () {
        // A credential request's link is opened with no session: see its module.
        if (c.req.query('request') !== undefined) return yield* openCredentialRequest(c, app)
        const auth = requireSession(c)
        if (!auth.ok) return auth.response
        const name = c.req.param('name')
        if (name === undefined) return connectionError(c, 400, 'connection_name_required')
        const conn = findConnection(app, name)
        if (conn === undefined) return notFound(c, 'Connection not found')
        if (!isOAuth2(conn)) return connectionError(c, 400, 'connection_not_oauth2')

        const scopeGate = yield* gateAppScope(c, app, {
          conn,
          userId: auth.session.userId,
          power: 'edit',
        })
        if (scopeGate !== undefined) return scopeGate

        return yield* startConsent(c, app, {
          name,
          props: conn.props,
          userId: auth.session.userId,
        })
      })
    )
  )
}

function handleCallback(c: Context, app: App): Promise<Response> {
  return runHandlerEffect(
    c,
    answerFailures(
      c,
      Effect.gen(function* () {
        // A consent opened from a credential request's link completes with no
        // session; any other callback is bound to the session that opened it.
        const auth = requireSession(c)
        const caller = auth.ok
          ? { userId: auth.session.userId }
          : { unauthenticated: auth.response }
        const ctx = yield* resolveCallbackContext(c, app, caller)
        if ('response' in ctx) return ctx.response
        if ('link' in ctx) {
          const page: Response = yield* completeCredentialLinkCallback(c, app, ctx.link)
          return page
        }

        const stored = yield* completeAuthorization(c, ctx)
        if ('response' in stored) return stored.response
        return shapedJson(
          c,
          { success: true, connectionId: stored.connectionId },
          connectionCallbackResponseSchema
        )
      })
    )
  )
}

function handleStatus(c: Context, app: App): Promise<Response> {
  return runHandlerEffect(
    c,
    answerFailures(
      c,
      Effect.gen(function* () {
        const auth = requireSession(c)
        if (!auth.ok) return auth.response
        const { session } = auth
        const name = c.req.param('name')
        if (name === undefined) return connectionError(c, 400, 'connection_name_required')
        const conn = findConnection(app, name)
        if (conn === undefined) return notFound(c, 'Connection not found')
        const scopeGate = yield* gateAppScope(c, app, {
          conn,
          userId: session.userId,
          power: 'read',
        })
        if (scopeGate !== undefined) return scopeGate
        if (usesClientCredentials(conn)) return yield* clientCredentialsStatus(c, conn)

        const scope = isOAuth2(conn) ? effectiveScope(conn.props) : 'user'
        const result = yield* readConnectionStatus({ name, userId: session.userId, scope }).pipe(
          Effect.result
        )
        if (result._tag === 'Failure') {
          logError('[connections] status lookup failed', result.failure)
          return connectionError(c, 500, 'status_lookup_failed')
        }
        const { connected, expiresAt } = result.success
        return shapedJson(
          c,
          {
            name,
            type: conn.type,
            status: deriveConnectionState(result.success),
            connected,
            expiresAt: expiresAt?.toISOString() ?? null,
          },
          connectionStatusResponseSchema
        )
      })
    )
  )
}

function handleDisconnect(c: Context, app: App): Promise<Response> {
  return runHandlerEffect(
    c,
    answerFailures(
      c,
      Effect.gen(function* () {
        const auth = requireSession(c)
        if (!auth.ok) return auth.response
        const { session } = auth
        const name = c.req.param('name')
        if (name === undefined) return connectionError(c, 400, 'connection_name_required')
        const conn = findConnection(app, name)
        if (conn === undefined) return notFound(c, 'Connection not found')
        const scopeGate = yield* gateAppScope(c, app, {
          conn,
          userId: session.userId,
          power: 'edit',
        })
        if (scopeGate !== undefined) return scopeGate

        const result = yield* disconnectConnection({
          conn,
          isOAuth2: isOAuth2(conn),
          userId: session.userId,
        }).pipe(Effect.result)
        if (result._tag === 'Failure') {
          logError('[connections] disconnect failed', result.failure)
          return connectionError(c, 500, 'disconnect_failed')
        }
        return shapedJson(
          c,
          { success: true, deleted: result.success },
          connectionDisconnectResponseSchema
        )
      })
    )
  )
}

export function chainConnectionRoutes(honoApp: Hono, app: App): Hono {
  return honoApp
    .get('/api/connections/:name/authorize', (c) => handleAuthorize(c, app))
    .post('/api/connections/:name/authorize', (c) => pressCredentialRequest(c, app))
    .get('/api/connections/:name/callback', (c) => handleCallback(c, app))
    .post('/api/connections/:name/credential-requests', (c) => handleAskCredentialRequest(c, app))
    .get('/api/connections/:name/status', (c) => handleStatus(c, app))
    .get('/api/connections/:name/users', (c) => handleListUsers(c, app))
    .get('/api/connections/:name/gif-search', (c) => handleGifSearch(c, app))
    .get('/api/connections/:name/gifs/:id', (c) => handleGifMedia(c, app, false))
    .get('/api/connections/:name/gifs/:id/preview', (c) => handleGifMedia(c, app, true))
    .delete('/api/connections/:name/disconnect', (c) => handleDisconnect(c, app))
}
