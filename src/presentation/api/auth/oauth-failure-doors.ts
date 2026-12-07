/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Where connecting an AI client fails, registered ahead of the sign-in
 * library's `/api/auth/*` catch-all.
 *
 * ─── ONE PAGE FOR EVERY FAILURE ─────────────────────────────────────────────
 *
 * Every failure a person's browser meets on the way to the consent screen
 * ends on the engine's failure page (`render/page/oauth-failure-document.ts`),
 * in the app's language: the authorize request, when the library would send
 * the browser to its error page or answer a person with JSON
 * ({@link authorizeAnswer}, called by the authorize route); the library's
 * error page itself (`GET /api/auth/error`), which the library is configured
 * to reach by a path on the origin the browser is already on, never an address
 * read from the request; and a consent screen whose signed request was altered
 * or is past its lifetime. The page names a reason read from the OAuth error
 * code and from what the request said about the client, never a description
 * carried in the link.
 *
 * A program asking for JSON keeps the library's answers unchanged.
 *
 * The library's error page also receives a sign-in that did not finish with
 * no application behind it (a provider's cancellation, a lost sign-in state):
 * one sentence about signing in for every such code, and a link back to the
 * app's sign-in page, read from its configuration.
 *
 * ─── THE CLIENT IS TOLD WHEN IT IS KNOWN ────────────────────────────────────
 *
 * Where the library sends the browser back to a registered client's registered
 * address, it stays so. With the AI tools not served over HTTP (MCP off, or
 * on over stdio), a client asking for them is sent `invalid_target`, its
 * `state`, and a sentence a person can read in place of the library's.
 *
 * ─── A SUSPENDED ACCOUNT IS TOLD WHO TO ASK ─────────────────────────────────
 *
 * The library refuses a banned account's sign-in (`BANNED_USER`) only once
 * its password is right, with a sentence pointing to a "support" the app does
 * not have. That sentence is replaced by the app's own, naming its
 * administrator, in its language.
 */

import { fillPlaceholders } from '@/domain/kernel/format/placeholder-format'
import { loginPageOf } from '@/domain/models/app/auth/login-page-service'
import {
  metadataDocumentHost,
  oauthFailureReasonOf,
} from '@/domain/models/app/auth/oauth-failure-service'
import { resolveInterpreterString } from '@/domain/models/app/languages/translation-resolver'
import { logError } from '@/infrastructure/logging/logger'
import { replaceResponse } from '@/presentation/api/runtime/replace-response'
import { mcpToolsServedFor } from '@/presentation/api/runtime/request-mcp-tools'
import { renderOAuthFailureDocument } from '../../render/page/oauth-failure-document'
import type { OAuthConsentWords } from '../../render/page/oauth-consent-document'
import type { OAuthFailurePage } from '../../render/page/oauth-failure-document'
import type { App } from '@/domain/models/app'
import type { OAuthFailureReason } from '@/domain/models/app/auth/oauth-failure-service'
import type { createAuthInstance } from '@/infrastructure/auth/better-auth/auth'
import type { AuthRuntime } from '@/infrastructure/auth/better-auth/server-runtime'
import type { Context, Hono, Next } from 'hono'

type AuthInstance = Readonly<ReturnType<typeof createAuthInstance>>

/** The library's signature check, handed in from the auth runtime the server loaded at boot. */
type SignedRequestCheck = AuthRuntime['isSignedAuthorizeRequest']

/** The library's error page path, which the engine answers instead. */
export const OAUTH_ERROR_PATH = '/api/auth/error'

/** The failure page's words in the app's default language, `sovrium.oauthError.*` overrides applied. */
export const failureWords =
  (app: App, lang: string): OAuthConsentWords =>
  (key, values = {}) =>
    fillPlaceholders(resolveInterpreterString(key, lang, app.languages), values)

/** Whether the request is a person's browser asking for a page, not a program. */
const wantsPage = (c: Context): boolean => (c.req.header('accept') ?? '').includes('text/html')

/**
 * The failure page for a reason, answered with `status`, never cached.
 *
 * @param c - the request's context
 * @param app - the app configuration
 * @param input - the reason, the status, and the values and way back the page offers
 * @returns the page response
 */
export const failurePageResponse = (
  c: Context,
  app: App,
  input: Pick<OAuthFailurePage, 'reason' | 'values' | 'back' | 'signInPath'> & {
    readonly status: 200 | 400
  }
): Response => {
  const lang = app.languages?.default ?? 'en'
  const colors = app.design?.colors
  return c.html(
    renderOAuthFailureDocument({
      reason: input.reason,
      appName: app.name,
      lang,
      word: failureWords(app, lang),
      colors: {
        background: colors?.background,
        foreground: colors?.foreground,
        primary: colors?.primary,
      },
      ...(input.values === undefined ? {} : { values: input.values }),
      ...(input.back === undefined ? {} : { back: input.back }),
      ...(input.signInPath === undefined ? {} : { signInPath: input.signInPath }),
    }),
    input.status,
    { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow' }
  )
}

/** The page for an OAuth error code, the client the authorize request named, if any. */
const pageForError = (
  c: Context,
  app: App,
  error: string | undefined,
  clientId: string | undefined
): Response => {
  const reason: OAuthFailureReason = oauthFailureReasonOf({
    error,
    clientId,
    mcpOn: mcpToolsServedFor(c),
  })
  const host = metadataDocumentHost(clientId)
  return failurePageResponse(c, app, {
    reason,
    status: 400,
    ...(host === undefined ? {} : { values: { host } }),
    // The app's own sign-in page, from its configuration: nothing of the request.
    ...(reason === 'sign-in' ? { signInPath: loginPageOf(app.auth) } : {}),
  })
}

/** The OAuth error code of a JSON answer, `undefined` when it carries none. */
const errorCodeOf = async (response: Response): Promise<string | undefined> => {
  const body: unknown = await response
    .clone()
    .json()
    .catch(() => undefined)
  if (typeof body !== 'object' || body === null) return undefined
  const { error } = body as { readonly error?: unknown }
  return typeof error === 'string' ? error : undefined
}

/** The library's redirect with the AI tools' refusal reworded for a person. */
const withMcpOffDescription = (app: App, response: Response, target: URL): Response => {
  const lang = app.languages?.default ?? 'en'
  target.searchParams.set(
    'error_description',
    failureWords(app, lang)('oauthError.mcpOffDescription', { app: app.name })
  )
  const headers = new Headers(response.headers)
  headers.set('location', target.toString())
  return new Response(null, { status: response.status, headers })
}

/** The origin a path-only `Location` is read against; it never leaves the server. */
const THIS_APP = 'http://this-app.invalid'

/** Where a library redirect sends the browser, and whether it is a path on this app. */
const redirectTargetOf = (
  response: Response
): { readonly target: URL; readonly onThisApp: boolean } | undefined => {
  const location = response.headers.get('location')
  if (response.status < 300 || response.status >= 400 || location === null) return undefined
  const target = new URL(location, THIS_APP)
  return { target, onThisApp: target.origin === THIS_APP }
}

/** A library redirect: to its error page (the engine's page instead), or to a client. */
const redirectAnswer = (
  c: Context,
  app: App,
  input: {
    readonly response: Response
    readonly target: URL
    readonly onThisApp: boolean
    readonly clientId?: string
  }
): Response => {
  const { response, target, onThisApp, clientId } = input
  // Only the library's own error page, a path on this app (its `errorURL` is
  // one): a client whose registered address ends in the same path still gets its answer.
  if (onThisApp && target.pathname === OAUTH_ERROR_PATH && wantsPage(c)) {
    return pageForError(c, app, target.searchParams.get('error') ?? undefined, clientId)
  }
  const mcpOff = !mcpToolsServedFor(c)
  if (!onThisApp && mcpOff && target.searchParams.get('error') === 'invalid_target') {
    return withMcpOffDescription(app, response, target)
  }
  return response
}

/**
 * What a browser is answered for an authorize request the library refused:
 * its error page, or its JSON refusal of a client, becomes the engine's page.
 * With the AI tools off, a registered client asking for them is sent back a
 * sentence a person can read. Anything else is the library's answer.
 *
 * @param c - the authorize request's context
 * @param app - the app configuration
 * @param response - the library's answer
 * @returns the answer to send
 */
export const authorizeAnswer = async (
  c: Context,
  app: App,
  response: Response
): Promise<Response> => {
  const clientId = c.req.query('client_id')
  const redirect = redirectTargetOf(response)
  if (redirect !== undefined) return redirectAnswer(c, app, { response, ...redirect, clientId })
  if (response.status === 400 && wantsPage(c)) {
    return pageForError(c, app, await errorCodeOf(response), clientId)
  }
  return response
}

/**
 * Whether the consent screen was opened with a request the library issued: a
 * client and a signature or a lifetime. A bare link naming only a client is
 * not one; it shows the screen, and Allow is refused by the library.
 */
const carriesSignedRequest = (c: Context): boolean =>
  (c.req.query('client_id') ?? '') !== '' &&
  (c.req.query('sig') !== undefined || c.req.query('exp') !== undefined)

/**
 * The consent screen's request is checked before the screen is drawn: a
 * signed-in person opening a request altered on the way, or past its lifetime,
 * is told it is no longer valid, and is offered no Allow. A signed-out visitor
 * is left to the screen, which sends her to sign in first.
 */
const checkConsentRequest =
  (authInstance: AuthInstance, app: App, isSignedAuthorizeRequest: SignedRequestCheck) =>
  async (c: Context, next: Next): Promise<Response | void> => {
    if (c.req.method !== 'GET' || !carriesSignedRequest(c)) return next()
    const session = await authInstance.api.getSession({ headers: c.req.raw.headers })
    if (session === null) return next()
    const query = new URL(c.req.url).search.replace(/^\?/, '')
    // A check that cannot run refuses the screen, the closed answer (logged).
    const signed = await isSignedAuthorizeRequest(authInstance, query).catch((cause: unknown) => {
      logError('[oauth-consent] the consent request signature could not be checked', cause)
      return false
    })
    if (signed) return next()
    return failurePageResponse(c, app, { reason: 'request-expired', status: 400 })
  }

/** A suspended account's sign-in refusal, reworded to name the app's administrator. */
const suspendedWording =
  (app: App) =>
  async (c: Context, next: Next): Promise<void> => {
    await next()
    if (c.res.status !== 403) return
    const body: unknown = await c.res
      .clone()
      .json()
      .catch(() => undefined)
    if (typeof body !== 'object' || body === null) return
    if ((body as { readonly code?: unknown }).code !== 'BANNED_USER') return
    const lang = app.languages?.default ?? 'en'
    const message = failureWords(app, lang)('oauthError.accountSuspended', { app: app.name })
    const headers = new Headers(c.res.headers)
    headers.delete('content-length')
    replaceResponse(c, new Response(JSON.stringify({ ...body, message }), { status: 403, headers }))
  }

/**
 * Chain the failure doors onto the Hono app, ahead of the library's catch-all.
 *
 * @param honoApp - Hono application instance
 * @param authInstance - the app's sign-in library instance
 * @param app - the app configuration
 * @param isSignedAuthorizeRequest - the library's check of a signed authorization request
 * @returns the Hono app with the doors chained
 */
export const setupOauthFailureDoors = (
  honoApp: Readonly<Hono>,
  authInstance: AuthInstance,
  app: App,
  isSignedAuthorizeRequest: SignedRequestCheck
): Readonly<Hono> =>
  honoApp
    .use('/api/auth/sign-in/*', suspendedWording(app))
    .use('/oauth/consent', checkConsentRequest(authInstance, app, isSignedAuthorizeRequest))
    .get(OAUTH_ERROR_PATH, (c) => pageForError(c, app, c.req.query('error'), undefined))
