/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The routes `setupAuthRoutes` registers ahead of Better Auth's own catch-all:
 * the root-level OAuth discovery documents the RFCs require, the admin user
 * list with the AI agent users filtered out, and the language cookie a saved
 * language is written to.
 */
import { type Context, type Hono } from 'hono'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import { SEARCH_TERM_MAX_LENGTH } from '@/domain/models/api/search-term'
import { EXACT_MATCH_MAX_LENGTH } from '@/domain/models/api/text-parameter-bounds'
import { roleLabelFor } from '@/domain/models/app/auth/readable-name-service'
import {
  findDeclaredLanguageCode,
  LANGUAGE_PREFERENCE_COOKIE,
} from '@/domain/models/app/languages/language-detection'
import {
  BUILT_IN_WORD_LANGUAGES,
  readSavedLanguage,
} from '@/domain/models/app/languages/saved-language-service'
import { resolveTranslationPattern } from '@/domain/models/app/languages/translation-resolver'
import { queryBoundsRefusal } from '@/presentation/api/runtime/text-parameter-refusal'
import type { App } from '@/domain/models/app'
import type { Languages } from '@/domain/models/app/languages/language'
// Both type-only: the auth instance and the OAuth metadata handlers arrive as
// parameters (`authInstance`, `runtime`) from `createHonoApp`, which loads the
// Better Auth package once, at boot, only when `app.auth` is set.
import type { createAuthInstance } from '@/infrastructure/auth/better-auth/auth'
import type { AuthRuntime } from '@/infrastructure/auth/better-auth/server-runtime'

/**
 * Serve the RFC 9728 protected-resource metadata document at the root path.
 *
 * The document itself is built by the `mcp()` plugin — Sovrium no longer
 * maintains its shape, so fields the plugin adds (the DPoP signing algorithms,
 * the scopes the resource actually accepts) arrive without a code change here.
 *
 * The route still exists because the plugin cannot serve it on its own under
 * Sovrium's mounting. Better Auth is mounted at `/api/auth/*`, and the plugin
 * matches the request's full pathname against the ROOT well-known path, which
 * no request reaching Better Auth ever has. Unlike the authorization-server and
 * OpenID documents, which the provider exports mountable handlers for
 * (`oauthProviderAuthServerMetadata`, `oauthProviderOpenIdConfigMetadata`),
 * there is no exported helper for this one — so a root route that forwards is
 * the only way the document is reachable at all.
 *
 * Both the bare path and the resource-suffixed form are registered: RFC 9728
 * §3.1 derives the metadata URL by inserting the resource's own path, and the
 * plugin answers on both. The resource's path is the MCP mount
 * (`MCP_MOUNT_PATH`, default `/mcp`), so the suffixed form follows it.
 *
 * Mounted only when `app.auth` is configured (same gate as the plugin itself).
 */
export const setupOauthProtectedResourceRoute = (
  honoApp: Readonly<Hono>,
  authInstance: Readonly<ReturnType<typeof createAuthInstance>>,
  app: App | undefined,
  runtime: Pick<AuthRuntime, 'mcpResourcePath'>
): Readonly<Hono> => {
  if (!app?.auth) return honoApp

  // Forward the request verbatim. The `mcp()` plugin matches on the FULL
  // pathname, so it only recognises the request when the root path reaches
  // Better Auth unrewritten — rewriting it to sit under `/api/auth` is exactly
  // what makes the plugin ignore it. The plugin names no `resource_name`
  // (RFC 9728), so the app's display name, else its name, is added here: from
  // the config, never from the request.
  const resourceName = app.displayName ?? app.name
  const serveProtectedResourceMetadata = async (c: Readonly<Context>): Promise<Response> => {
    const response = await authInstance.handler(c.req.raw)
    if (c.req.method !== 'GET' || response.status !== 200) return response
    const document = (await response.json()) as Readonly<Record<string, unknown>>
    const headers = new Headers(response.headers)
    headers.delete('content-length')
    return new Response(JSON.stringify({ ...document, resource_name: resourceName }), {
      status: response.status,
      headers,
    })
  }

  return honoApp
    .get('/.well-known/oauth-protected-resource', serveProtectedResourceMetadata)
    .get(
      `/.well-known/oauth-protected-resource${runtime.mcpResourcePath()}`,
      serveProtectedResourceMetadata
    )
}

/** Synthetic email-domain suffix that identifies an AI agent user record. */
const AGENT_EMAIL_SUFFIX = '@agents.sovrium.local'

/** The users list's search, at most 200 characters, and its other filters, at most 256. */
const LIST_USERS_QUERY_BOUNDS = {
  searchValue: SEARCH_TERM_MAX_LENGTH,
  searchField: EXACT_MATCH_MAX_LENGTH,
  searchOperator: EXACT_MATCH_MAX_LENGTH,
  filterField: EXACT_MATCH_MAX_LENGTH,
  filterValue: EXACT_MATCH_MAX_LENGTH,
  filterOperator: EXACT_MATCH_MAX_LENGTH,
  sortBy: EXACT_MATCH_MAX_LENGTH,
  sortDirection: EXACT_MATCH_MAX_LENGTH,
} as const

/**
 * Intercept `GET /api/auth/admin/list-users` to exclude AI agent users.
 *
 * AI agents are stored in `auth.user` with a synthetic
 * `{name}@agents.sovrium.local` email so they inherit RBAC permissions
 *. They are NOT human users, so the
 * admin user-management list omits them by default. An operator can opt back
 * in with `?includeAgents=true`.
 *
 * The handler delegates the actual listing to Better Auth, then post-filters
 * the `users` array of the JSON response. The auth-check middleware has
 * already enforced a valid admin session for this path, so a non-200 / non-
 * JSON response is forwarded untouched.
 *
 * Registered BEFORE the `/api/auth/*` catch-all so Hono's first-match routing
 * picks it up.
 */
export const setupAgentUserListFilter = (
  honoApp: Readonly<Hono>,
  authInstance: Readonly<ReturnType<typeof createAuthInstance>>,
  app?: App
): Readonly<Hono> => {
  if (!app?.auth) return honoApp

  return honoApp.get('/api/auth/admin/list-users', async (c) => {
    // Held to its bounds before the sign-in library reads the request.
    const overBound = queryBoundsRefusal(c, LIST_USERS_QUERY_BOUNDS)
    if (overBound) return overBound
    const response = await authInstance.handler(c.req.raw)
    if (response.status !== 200) return response

    const includeAgents = c.req.query('includeAgents') === 'true'
    if (includeAgents) return response

    const body = (await response
      .clone()
      .json()
      .catch(() => undefined)) as { users?: ReadonlyArray<{ email?: unknown }> } | undefined
    if (body === undefined || !Array.isArray(body.users)) return response

    const filtered = body.users.filter(
      (user) => typeof user.email !== 'string' || !user.email.endsWith(AGENT_EMAIL_SUFFIX)
    )
    return c.json({ ...body, users: filtered }, 200)
  })
}

/**
 * The language a caller reads in, from the first of their preferences that
 * names one: their saved account language, then the `sovrium_language` cookie
 * the page they read was served by. A preference the app declares wins; one
 * only the built-in role words exist in (an English-only app read by a French
 * console) still reads those words; neither falls back to the app's default.
 */
const callerLanguage = (app: App, preferences: ReadonlyArray<string | undefined>): string => {
  const declared = (languages: Languages | undefined): string | undefined =>
    preferences
      .map((preference) => findDeclaredLanguageCode(languages, preference))
      .find((code) => code !== undefined)
  return (
    declared(app.languages) ?? declared(BUILT_IN_WORD_LANGUAGES) ?? app.languages?.default ?? 'en'
  )
}

/**
 * The caller's role as the app calls it, in the language they read: the role's
 * declared label (its `$t:` key translated), else the built-in words for a role
 * every app carries, else its name made readable.
 */
const sessionRoleLabel = (app: App, role: string, language: string): string =>
  roleLabelFor(app.auth, role, language, (text) =>
    resolveTranslationPattern(text, language, app.languages)
  )

/**
 * Intercept `GET /api/auth/get-session` to lay the caller's `roleLabel` on the
 * envelope: their role as the app calls it, in their own language — what
 * `session: roleLabel` and `$session.roleLabel` read. Composed here because the
 * browser holds neither `auth.roles` nor the app's translations.
 *
 * Better Auth's own answer is kept whole — status, headers (a refreshed session
 * cookie included) and every field — and an answer that is not a signed-in
 * envelope is forwarded untouched. Registered before the `/api/auth/*`
 * catch-all so Hono's first-match routing picks it up.
 */
export const setupSessionRoleLabel = (
  honoApp: Readonly<Hono>,
  authInstance: Readonly<ReturnType<typeof createAuthInstance>>,
  app?: App
): Readonly<Hono> => {
  if (!app?.auth) return honoApp

  return honoApp.get('/api/auth/get-session', async (c) => {
    const response = await authInstance.handler(c.req.raw)
    if (response.status !== 200) return response
    const body = (await response
      .clone()
      .json()
      .catch(() => undefined)) as
      { user?: { role?: unknown; language?: unknown } & Record<string, unknown> } | null | undefined
    const user = body?.user
    if (user === undefined || typeof user.role !== 'string') return response
    const saved = typeof user.language === 'string' ? user.language : undefined
    const language = callerLanguage(app, [saved, getCookie(c, LANGUAGE_PREFERENCE_COOKIE)])
    const headers = new Headers(response.headers)
    headers.delete('content-length')
    return new Response(
      JSON.stringify({
        ...body,
        user: {
          ...user,
          ...(saved === undefined ? {} : { language: readSavedLanguage(app.languages, saved) }),
          roleLabel: sessionRoleLabel(app, user.role, language),
        },
      }),
      { status: 200, headers }
    )
  })
}

/**
 * Write a language saved through `POST /api/auth/update-user` to this
 * browser's `sovrium_language` cookie as well as to the account, so a page that
 * reads the cookie before any session — a signed-out page, a surface composed
 * without the caller — reads the language the operator just chose rather than
 * an older one. The order the server resolves a language in is unchanged: a
 * saved account language still outranks the cookie.
 *
 * Middleware rather than a route: the update itself stays Better Auth's,
 * through the catch-all and everything it applies. The cookie is written only
 * when the update succeeded, with the value Better Auth's language guard just
 * accepted; it carries no authority (the server clamps it to the languages it
 * declares), so it is the switcher's cookie, not `HttpOnly`.
 *
 * A sign-out forgets it: the browser's next visitor reads the app's default
 * language until they choose one. Only this browser's cookie goes; a language
 * saved to the account stays, and comes back at the next sign-in.
 */
export const setupSavedLanguageCookie = (honoApp: Readonly<Hono>, app?: App): Readonly<Hono> => {
  if (!app?.auth) return honoApp

  honoApp.use('/api/auth/sign-out', async (c, next) => {
    await next()
    if (getCookie(c, LANGUAGE_PREFERENCE_COOKIE) === undefined) return
    deleteCookie(c, LANGUAGE_PREFERENCE_COOKIE, {
      path: '/',
      secure: new URL(c.req.url).protocol === 'https:',
    })
  })
  return honoApp.use('/api/auth/update-user', async (c, next) => {
    const body =
      c.req.method === 'POST'
        ? ((await c.req.raw
            .clone()
            .json()
            .catch(() => undefined)) as { language?: unknown } | null | undefined)
        : undefined
    await next()
    const language = body?.language
    if (c.res.status !== 200 || typeof language !== 'string' || language.trim() === '') return
    setCookie(c, LANGUAGE_PREFERENCE_COOKIE, language.trim(), {
      path: '/',
      maxAge: 31_536_000,
      sameSite: 'Lax',
      secure: new URL(c.req.url).protocol === 'https:',
    })
  })
}

/**
 * Register OAuth 2.1 / OIDC discovery endpoints at root domain level.
 *
 * Better Auth mounts the `oauth-provider` plugin under its basePath (`/api/auth`),
 * so the plugin's internal well-known routes resolve to
 * `/api/auth/.well-known/oauth-authorization-server` — NOT at the RFC-required
 * root path. The plugin exports `oauthProviderAuthServerMetadata` and
 * `oauthProviderOpenIdConfigMetadata` specifically for this mounting pattern.
 *
 * The issuer has a path (`<origin>/api/auth`), and the MCP authorization spec
 * tells a client to try three addresses built from it: RFC 8414 path insertion
 * (`/.well-known/oauth-authorization-server/api/auth`), OpenID Connect path
 * insertion (`/.well-known/openid-configuration/api/auth`) and OpenID Connect
 * path appending (`/api/auth/.well-known/openid-configuration`, Better Auth's
 * own route). The two insertion forms are registered here beside the root
 * addresses older clients try, all answering the same document: a client that
 * meets a 404 on the first address it builds gives up before sign-in.
 *
 * Only registered when `app.auth` is configured (same gate as the plugin itself).
 */
export const setupOauthWellKnownRoutes = (
  honoApp: Readonly<Hono>,
  authInstance: Readonly<ReturnType<typeof createAuthInstance>>,
  app: App | undefined,
  runtime: AuthRuntime
): Readonly<Hono> => {
  if (!app?.auth) return honoApp

  const authServerMetadataHandler = runtime.oauthProviderAuthServerMetadata(authInstance)
  const openIdConfigHandler = runtime.oauthProviderOpenIdConfigMetadata(authInstance)

  const issuerPath = new URL(runtime.mcpTokenIssuer()).pathname
  return honoApp
    .get('/.well-known/oauth-authorization-server', (c) => authServerMetadataHandler(c.req.raw))
    .get(`/.well-known/oauth-authorization-server${issuerPath}`, (c) =>
      authServerMetadataHandler(c.req.raw)
    )
    .get('/.well-known/openid-configuration', (c) => openIdConfigHandler(c.req.raw))
    .get(`/.well-known/openid-configuration${issuerPath}`, (c) => openIdConfigHandler(c.req.raw))
}
