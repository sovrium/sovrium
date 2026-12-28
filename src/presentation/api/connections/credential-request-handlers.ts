/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A connection's credential requests, over HTTP.
 *
 *   POST /api/connections/:name/credential-requests  → 201, the link, shown once
 *   GET  /api/connections/:name/authorize?request=…   → the link's page, one button
 *   POST /api/connections/:name/authorize             → a page moving on to the consent (form field `request`)
 *
 * **Asking** is for an admin who may edit operations, with a passkey session
 * where the app requires one for admins (`app-scope-gate.ts`): a caller with
 * no session, anyone else, a connection that does not exist, is not OAuth2 or
 * is not app-scoped are all answered the same `404` (S1, anti-enumeration).
 * The secret is 32 bytes of the CSPRNG, written base64url in the link; only
 * its SHA256 reaches the database. The link is built on the configured origin
 * (`ServerOrigin`), never on the request's `Host`, and its answer is never
 * cached. Asking revokes the connection's earlier unused links.
 *
 * **Opening** the link needs no session and writes nothing: it shows a fixed
 * page naming the app and the connection (`credential-link-pages.ts`), so a
 * mail scanner fetching it uses nothing up. Its button form-posts the secret
 * back (`application/x-www-form-urlencoded`, field `request`); no CSRF token
 * guards that post because the secret in the form IS the capability. The post
 * checks the link and the connection's configuration, uses nothing up either,
 * leaves a short-lived cookie binding the consent to this browser
 * (`credential-link-binding.ts`), and answers a page that moves the browser
 * on to the provider (`credentialLinkProviderPage`): a redirect answering the
 * post would be held to the page's `form-action 'self'`. An
 * unknown, used, expired or revoked link, a link carried to another
 * connection's address, and a link whose asker may no longer ask all show the
 * same page, answered `404`. Each address may open or post at most
 * {@link CREDENTIAL_LINK_RATE_LIMIT} links a minute.
 */

import { createHash, randomBytes } from 'node:crypto'
import { Effect } from 'effect'
import { ServerOrigin } from '@/application/ports/services/server-origin'
import {
  findConnection,
  type ConnectionDef,
} from '@/application/use-cases/connections/connection-definition'
import {
  createCredentialRequest,
  findUsableCredentialRequest,
} from '@/application/use-cases/connections/credential-requests'
import {
  connectionCredentialRequestBodySchema,
  connectionCredentialRequestResponseSchema,
} from '@/domain/models/api/connections'
import { credentialRequestLifetimeMs } from '@/domain/models/app/connections/credential-request-lifetime-service'
import { logError } from '@/infrastructure/logging/logger'
import { createSlidingWindowLimiter } from '@/infrastructure/process/sliding-window-limiter'
import { getRequestClientIp } from '@/presentation/api/middleware/client-ip'
import { notFound, requireSession } from '@/presentation/api/runtime/auth-helpers'
import { decodeJsonBody } from '@/presentation/api/runtime/request-body'
import { requestEnv } from '@/presentation/api/runtime/request-env'
import { answerFailures, runHandlerEffect, shapedJson } from '@/presentation/api/runtime/run-effect'
import { holdsAppScopePower, isAppScopedOAuth2 } from './app-scope-gate'
import { openConsent } from './consent-start'
import { bindThisBrowser } from './credential-link-binding'
import {
  credentialLinkButtonPage,
  credentialLinkPage,
  credentialLinkProviderPage,
} from './credential-link-pages'
import { resolveOAuth2PropsEnv } from './oauth-flow'
import { requireAuthCodeFields, type OAuth2Props } from './oauth2-props'
import type { App } from '@/domain/models/app'
import type { Context } from 'hono'

/** How many credential links one address may open a minute. */
export const CREDENTIAL_LINK_RATE_LIMIT = { maxRequests: 20, windowMs: 60_000 }

/** The bytes of randomness a link's secret carries: 256 bits. */
const SECRET_BYTES = 32

/** The same answer for every link that does not work, and every connection that has none. */
const NO_LINK = 'Connection not found'

/** The SHA256 of a link's secret: what the database keeps and looks the link up by. */
const hashOf = (secret: string): string => createHash('sha256').update(secret).digest('hex')

/** The connection `name` when it is an app-scoped OAuth2 one: the only kind with links. */
const appScopedOAuth2 = (
  app: App,
  name: string | undefined
): (ConnectionDef & { props: OAuth2Props }) | undefined => {
  const conn = name === undefined ? undefined : findConnection(app, name)
  return isAppScopedOAuth2(conn) ? (conn as ConnectionDef & { props: OAuth2Props }) : undefined
}

/** The per-address windows, one set per app a server runs. */
const limiters = new WeakMap<object, ReturnType<typeof createSlidingWindowLimiter>>()

/** Whether this address is over its budget of link openings, counting this one when it is not. */
const overBudget = (c: Context, app: App): boolean => {
  const windows = limiters.get(app) ?? createSlidingWindowLimiter()
  limiters.set(app, windows)
  const key = `connection-credential-link:${getRequestClientIp(c)}`
  const now = Date.now()
  const { maxRequests, windowMs } = CREDENTIAL_LINK_RATE_LIMIT
  if (windows.getRecent(key, windowMs, now).length >= maxRequests) return true
  windows.record(key, { windowMs, maxRequests }, now)
  return false
}

/** Why a request body is refused, and the field it is about. */
interface BodyRefusal {
  readonly message: string
  readonly field: string
}

/** The refusal of an `expiresIn` outside one hour to seven days. */
const LIFETIME_REFUSED: BodyRefusal = {
  message: 'expiresIn is hours ("48h") or days ("3d"), from one hour to seven days',
  field: 'expiresIn',
}

/** The link's lifetime in milliseconds, or why the body is refused. */
const lifetimeOf = async (c: Context): Promise<number | BodyRefusal> => {
  const { raw, decoded, unknownName } = await decodeJsonBody(
    c,
    connectionCredentialRequestBodySchema
  )
  if (raw === undefined) return credentialRequestLifetimeMs(undefined) ?? LIFETIME_REFUSED
  if (unknownName !== undefined) return { message: unknownName.message, field: unknownName.path }
  if (!decoded.success) return LIFETIME_REFUSED
  return credentialRequestLifetimeMs(decoded.data.expiresIn) ?? LIFETIME_REFUSED
}

/** `POST /api/connections/:name/credential-requests` — see the module header. */
export function handleAskCredentialRequest(c: Context, app: App): Promise<Response> {
  return runHandlerEffect(
    c,
    answerFailures(
      c,
      Effect.gen(function* () {
        const auth = requireSession(c)
        const conn = appScopedOAuth2(app, c.req.param('name'))
        if (!auth.ok || conn === undefined) return notFound(c, NO_LINK)
        if (!(yield* holdsAppScopePower(c, auth.session.userId, app, 'edit'))) {
          return notFound(c, NO_LINK)
        }
        // effect-promise: total -- `decodeJsonBody` reads an unreadable body as no body, never rejecting
        const lifetime = yield* Effect.promise(() => lifetimeOf(c))
        if (typeof lifetime !== 'number') return c.json({ success: false, ...lifetime }, 400)

        const secret = randomBytes(SECRET_BYTES).toString('base64url')
        const expiresAt = new Date(Date.now() + lifetime)
        const created = yield* createCredentialRequest({
          conn,
          createdBy: auth.session.userId,
          secretHash: hashOf(secret),
          expiresAt,
        })
        const origin = yield* (yield* ServerOrigin).current
        const path = `/api/connections/${encodeURIComponent(conn.name)}/authorize`
        // The link is shown once: no cache keeps it.
        c.header('Cache-Control', 'no-store')
        return shapedJson(
          c,
          {
            id: created.id,
            connection: conn.name,
            url: `${origin}${path}?request=${secret}`,
            expiresAt: expiresAt.toISOString(),
            replacesConnected: created.replacesConnected,
          },
          connectionCredentialRequestResponseSchema,
          201
        )
      })
    )
  )
}

/** The page every link that does not work shows. */
const noLongerWorks = (c: Context): Response => credentialLinkPage(c, 'no-longer-works', 404)

/** The too-many-attempts answer: the could-not-complete page, to retry a minute later. */
const tooManyAttempts = (c: Context): Response =>
  credentialLinkPage(c, 'could-not-complete', 429, { 'Retry-After': '60' })

/** The link `secret` opens on connection `name`, while it still works. */
const usableLink = (c: Context, app: App, secret: string) =>
  Effect.gen(function* () {
    const conn = appScopedOAuth2(app, c.req.param('name'))
    if (conn === undefined || secret === '') return undefined
    const request = yield* findUsableCredentialRequest({
      conn,
      secretHash: hashOf(secret),
      now: new Date(),
      app,
    })
    return request === undefined ? undefined : { conn, request }
  })

/**
 * Run one step of the link's road: a failure of the store answers the
 * could-not-complete page, logged with its cause, never an error envelope.
 */
const onTheLinkRoad = <R>(
  c: Context,
  step: Effect.Effect<Response, unknown, R>
): Effect.Effect<Response, never, R> =>
  step.pipe(
    Effect.catchCause((cause) =>
      Effect.sync(() => {
        logError('[connections] credential request link failed', cause)
        return credentialLinkPage(c, 'could-not-complete', 500)
      })
    )
  )

/** `GET /api/connections/:name/authorize?request=…` — the link's page; see the module header. */
export const openCredentialRequest = (c: Context, app: App) =>
  onTheLinkRoad(
    c,
    Effect.gen(function* () {
      if (overBudget(c, app)) return tooManyAttempts(c)
      const secret = c.req.query('request') ?? ''
      const link = yield* usableLink(c, app, secret)
      if (link === undefined) return noLongerWorks(c)
      return credentialLinkButtonPage(c, {
        appName: app.name,
        connection: link.conn.name,
        action: `/api/connections/${encodeURIComponent(link.conn.name)}/authorize`,
        secret,
      })
    }).pipe(Effect.withSpan('connections.open-credential-request'))
  )

/** The `request` field of a form post, or `undefined` for any other body. */
const formSecret = async (c: Context): Promise<string | undefined> => {
  const type = (c.req.header('Content-Type') ?? '').split(';')[0]?.trim().toLowerCase()
  if (type !== 'application/x-www-form-urlencoded') return undefined
  try {
    const value = new URLSearchParams(await c.req.text()).get('request')
    return value === null || value === '' ? undefined : value
  } catch {
    return undefined
  }
}

/** `POST /api/connections/:name/authorize` — the link's button; see the module header. */
export function pressCredentialRequest(c: Context, app: App): Promise<Response> {
  return runHandlerEffect(
    c,
    onTheLinkRoad(
      c,
      Effect.gen(function* () {
        if (overBudget(c, app)) return tooManyAttempts(c)
        // effect-promise: total -- `formSecret` reads an unreadable body as no field, never rejecting
        const secret = yield* Effect.promise(() => formSecret(c))
        if (secret === undefined) return noLongerWorks(c)
        const link = yield* usableLink(c, app, secret)
        if (link === undefined) return noLongerWorks(c)
        const callbackPath = `/api/connections/${link.conn.name}/callback`
        const ready = requireAuthCodeFields(
          c,
          resolveOAuth2PropsEnv(link.conn.props, app, requestEnv(c)),
          callbackPath
        )
        if ('response' in ready) return credentialLinkPage(c, 'unavailable', 503)
        // The cookie is set before the page is built, which carries it.
        const browserBindingHash = bindThisBrowser(c, link.conn.name)
        const opened = yield* openConsent(c, app, {
          name: link.conn.name,
          props: link.conn.props,
          // No person: the state is bound to the request and to this browser.
          userId: `credential-request:${link.request.id}`,
          credentialRequestId: link.request.id,
          browserBindingHash,
        })
        return 'address' in opened
          ? credentialLinkProviderPage(c, opened.address)
          : credentialLinkPage(c, 'could-not-complete', 500)
      }).pipe(Effect.withSpan('connections.press-credential-request'))
    )
  )
}
