/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `GET /oauth/connected-apps` — the AI clients a person connected to her
 * account, and where she disconnects one.
 *
 * An engine page beside `/oauth/consent`, in the same slot and for the same
 * reasons (`oauth-consent-routes.ts`): registered after the static assets and
 * before the page routes, and only for an app with an `auth` block, because
 * without one there is no OAuth server and nothing to connect. Every app with
 * sign-in has it, whatever pages its author built, and the consent screen
 * links to it.
 *
 * A visitor with no session, or with an API key, is sent to the app's sign-in
 * page with this page as the way back, before anything is read. The page lists
 * the signed-in person's own connections only; the disconnect is the account
 * API's (`connected-apps-routes.ts`), which ends the connection for real.
 */

import { Data, Effect } from 'effect'
import { ProcessEnv } from '@/application/ports/services/process-env'
import { fillPlaceholders } from '@/domain/kernel/format/placeholder-format'
import { loginPageOf } from '@/domain/models/app/auth/login-page-service'
import { resolveInterpreterString } from '@/domain/models/app/languages/translation-resolver'
import { mcpHttpToolsMountedIn } from '@/domain/models/process-env/mcp-http-tools'
import { runHandlerEffect } from '@/presentation/api/runtime/run-effect'
import { renderConnectedAppsDocument } from '../../render/page/oauth-connected-apps-document'
import { connectedAppRows } from './connected-app-rows'
import { signInRedirectFor } from './oauth-consent-routes'
import { personOnPage } from './organization-caller'
import type { OAuthConsentWords } from '../../render/page/oauth-consent-document'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { Context, Hono } from 'hono'

/** The page's path. */
export const CONNECTED_APPS_PATH = '/oauth/connected-apps'

/** The page's words in the app's default language, `sovrium.oauthConnectedApps.*` overrides applied. */
const pageWords =
  (app: App, lang: string): OAuthConsentWords =>
  (key, values = {}) =>
    fillPlaceholders(resolveInterpreterString(key, lang, app.languages), values)

/** The page tier's session reader did not answer. */
class ConnectedAppsSessionReadError extends Data.TaggedError('ConnectedAppsSessionReadError')<{
  readonly cause: unknown
}> {}

/** The page for one request, as one program; a failure is a defect the error boundary answers. */
const connectedAppsResponse = (
  c: Context,
  app: App,
  getSession: (headers: Headers) => Promise<SessionInfo | undefined>,
  loginPage: string
) =>
  Effect.gen(function* () {
    const read = yield* Effect.tryPromise({
      try: () => getSession(c.req.raw.headers),
      catch: (cause) => new ConnectedAppsSessionReadError({ cause }),
    })
    const session = personOnPage(read)
    if (session === undefined) return c.redirect(signInRedirectFor(c.req.url, loginPage), 302)

    const rows = yield* connectedAppRows(app, session.userId)
    // The tables and automations are named only while the AI tools are mounted, as on the consent screen.
    const toolsServed = mcpHttpToolsMountedIn(yield* ProcessEnv)
    const lang = app.languages?.default ?? 'en'
    const html = renderConnectedAppsDocument(
      rows.map(({ row, organizations }) => ({
        ...row,
        tables: toolsServed ? row.tables : undefined,
        organizations,
      })),
      {
        appName: app.name,
        lang,
        word: pageWords(app, lang),
        colors: {
          background: app.design?.colors?.background,
          foreground: app.design?.colors?.foreground,
          primary: app.design?.colors?.primary,
        },
        loginPage,
      }
    )
    return c.html(html, 200, {
      'Cache-Control': 'no-store',
      'X-Robots-Tag': 'noindex, nofollow',
    })
  }).pipe(Effect.orDie)

/**
 * Setup the connected apps page.
 *
 * @param honoApp - Hono application instance.
 * @param app - Decoded app configuration.
 * @param getSession - the page tier's session reader.
 * @returns The Hono app with the page chained (unchanged without auth).
 */
export function setupOauthConnectedAppsRoutes(
  honoApp: Readonly<Hono>,
  app: App,
  getSession: ((headers: Headers) => Promise<SessionInfo | undefined>) | undefined
): Readonly<Hono> {
  if (!app.auth || getSession === undefined) return honoApp
  const loginPage = loginPageOf(app.auth)
  return honoApp.get(CONNECTED_APPS_PATH, (c) =>
    runHandlerEffect(c, connectedAppsResponse(c, app, getSession, loginPage))
  )
}
