/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `GET /oauth/consent` — the human-facing half of the authorization-code flow.
 *
 * Better Auth's OAuth provider is configured with `consentPage: '/oauth/consent'`
 * (`plugins/oauth-server.ts`) and duly redirects the browser there whenever a
 * non-trusted client needs consent. Until this route existed, that redirect
 * landed on a 404: every OAuth spec in the suite was green only because
 * `[internal ref]` steps over the page and POSTs
 * `/api/auth/oauth2/consent` directly — an API call no browser makes. The token
 * machinery was proven; the screen a real MCP client reaches was not.
 *
 * ─── A PLATFORM ROUTE, IN THE SHORT-LINK SLOT ───────────────────────────────
 *
 * Structurally `/s/design-system/:token` and `/l/:slug`: registered AFTER the
 * static assets, so a real shipped file still wins, and BEFORE
 * `setupPageRoutes`, whose `/:lang/*` route would otherwise match
 * `/oauth/consent` and render a terminal 404 instead of calling `next()`.
 *
 * Unlike those two it is gated on `app.auth`. The OAuth provider is only
 * mounted when auth is configured (`buildOauthServerPlugin` returns `[]`
 * otherwise), so on an app with no auth there is no flow that can reach this
 * page and no client table to read — the route must not exist rather than
 * answer for a provider that isn't there.
 *
 * ─── A SIGNED-OUT VISITOR IS SENT TO SIGN IN, BEFORE ANY CLIENT LOOKUP ──────
 *
 * A consent decision needs a signed-in user: Better Auth's consent POST
 * answers 401 without a session. So a visitor with no session is redirected to
 * the app's sign-in page (`auth.loginPage`, default `/login` — the same
 * `loginPage` the OAuth plugin is configured with), carrying the way back as
 * `callbackURL`. That redirect is answered
 * BEFORE the client is looked up, and identically for a known, an unknown or a
 * disabled `client_id`: a status that differed would let a signed-out prober
 * tell registered client ids apart.
 *
 * The redirect cannot be turned into an open redirect. `Location` is a
 * relative path naming the configured sign-in page, which validate holds to an
 * app-relative path (one leading `/`, no host, query or fragment) and
 * `loginPageOf` re-checks, so no host — forwarded or otherwise — is ever read.
 * The `callbackURL` is this request's own `pathname + search`, so it always
 * starts with `/oauth/consent?`; a `callbackURL` an attacker placed in the
 * consent link stays encoded INSIDE it and is never promoted to the login
 * URL's own parameter.
 *
 * ─── ONE ANSWER FOR EVERY REFUSAL ───────────────────────────────────────────
 *
 * Missing `client_id`, unknown `client_id`, disabled client, database failure:
 * all `c.notFound()`. A consent screen that renders for a client_id that was
 * never registered is a phishing page with extra steps — an attacker who can
 * choose the query string could otherwise put an arbitrary "authorize access"
 * screen on the operator's own domain. And distinguishing "unknown" from
 * "disabled" would make the page an oracle for which client_ids exist
 * (standing rule S1).
 *
 * ─── ONE VERB ───────────────────────────────────────────────────────────────
 *
 * Only `.get` is registered. The accept/deny decision is a POST to Better
 * Auth's own `/api/auth/oauth2/consent`, which owns the signed-query check and
 * the code issue; this route renders and nothing else.
 */

import { Data, Effect } from 'effect'
import {
  OrganizationBoundary,
  withinReach,
} from '@/application/ports/services/organization-boundary'
import { ProcessEnv, type ProcessEnvShape } from '@/application/ports/services/process-env'
import { findOAuthServerClient } from '@/application/use-cases/auth/oauth-caller-standing'
import {
  listOAuthConnections,
  oauthConnectionAccessIn,
} from '@/application/use-cases/auth/oauth-connections'
import { reachApprovedFor } from '@/application/use-cases/auth/program-approval'
import { fillPlaceholders } from '@/domain/kernel/format/placeholder-format'
import { loginPageOf, signInRedirectPath } from '@/domain/models/app/auth/login-page-service'
import {
  displayedClientName,
  identifyingHost,
} from '@/domain/models/app/auth/oauth-client-identity-service'
import { NO_GRANT_ROLE } from '@/domain/models/app/auth/permission-evaluation'
import { isAdminTier } from '@/domain/models/app/auth/roles'
import { toGrantingRole } from '@/domain/models/app/auth/roles/granting-role-service'
import { roleSegments } from '@/domain/models/app/auth/roles/role-write-validation'
import { resolveInterpreterString } from '@/domain/models/app/languages/translation-resolver'
import { mcpHttpToolsMountedIn } from '@/domain/models/process-env/mcp-http-tools'
import { logError } from '@/infrastructure/logging/logger'
import { answerNotFound, runHandlerEffect } from '@/presentation/api/runtime/run-effect'
import { renderOAuthConsentDocument } from '../../render/page/oauth-consent-document'
import {
  aiChangesNothingFor,
  aiReachOf,
  type AiChangeJudge,
  type AiReach,
} from './connected-app-rows'
import { CONSENT_ORGANIZATION_HEADER, consentOrganizationsOf } from './oauth-consent-organization'
import { failurePageResponse } from './oauth-failure-doors'
import { personOnPage } from './organization-caller'
import type {
  OAuthConsentColors,
  OAuthConsentWords,
} from '../../render/page/oauth-consent-document'
import type { OAuthClientRecord } from '@/application/ports/repositories/auth/oauth-server-repository'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { Context, Hono } from 'hono'

/** The palette the consent screen borrows from the app's own theme. */
const consentColors = (app: App): OAuthConsentColors => {
  const colors = app.design?.colors
  return {
    background: colors?.background,
    foreground: colors?.foreground,
    primary: colors?.primary,
  }
}

/** The reach the screen names: the tables and automations, or nothing at all while MCP is off. */
const reachField = (reach: AiReach | undefined) =>
  reach === undefined ? {} : { aiTables: reach.tables, aiAutomations: reach.automations }

/**
 * Who is connecting, and whether the console scope would list her anything
 * (an admin-tier role), which the screen words differently.
 */
const consentAccountOf = (app: App, session: SessionInfo) => ({
  email: session.email,
  role: session.role,
  adminTier: roleSegments(session.role).some((segment) => isAdminTier(segment, { auth: app.auth })),
})

/** The screen's words in the app's default language, `sovrium.oauthConsent.*` overrides applied. */
const consentWords =
  (app: App, lang: string): OAuthConsentWords =>
  (key, values = {}) =>
    fillPlaceholders(resolveInterpreterString(key, lang, app.languages), values)

/**
 * The sign-in redirect for a signed-out visitor: the app's sign-in page
 * (`auth.loginPage`, default `/login`) on this origin, with this request's own
 * path and query as the only `callbackURL`.
 *
 * Built from the request URL's `pathname` and `search` alone — never from a
 * `Host` or `X-Forwarded-Host` header, and never from a `callbackURL` the
 * query carries — and returned relative, so the browser resolves it against
 * the origin it is already on. The sign-in page itself is an app-relative path
 * (`loginPageOf` re-checks it), so the redirect cannot leave this origin.
 *
 * @param requestUrl - the consent request's URL
 * @param loginPage - the app's sign-in page path
 * @returns a same-origin, relative `Location` value
 */
export const signInRedirectFor = (requestUrl: string, loginPage: string): string => {
  const { pathname, search } = new URL(requestUrl)
  return signInRedirectPath(loginPage, `${pathname}${search}`)
}

/** What her standing connection to the client may do, in the organisation the screen speaks of. */
const standingAccessOf = (userId: string, clientId: string) =>
  Effect.gen(function* () {
    const spokenOf = yield* OrganizationBoundary
    if (spokenOf.kind === 'one') {
      const { organizationId } = spokenOf
      return yield* oauthConnectionAccessIn({ userId, clientId, organizationId })
    }
    const connections = yield* listOAuthConnections(userId)
    return connections.find((connection) => connection.clientId === clientId)?.access
  })

/**
 * What the screen says the client will reach as her (the tables and the
 * manual automations, named only while the AI tools exist, MCP on: the whole
 * grant, whatever access she then chooses), and whether she is asked what it
 * may do:
 * an account the AI tools let change nothing is told it will only read. A
 * person already connected to the client is asked starting from the access
 * that connection has, so Allow keeps it unless she changes it. All of it is
 * judged in the reach the program runs in, which is the organisation the screen
 * speaks of in an app serving several.
 */
const reachAndAccessOf = (
  app: App,
  session: SessionInfo,
  asked: { readonly clientId: string; readonly judge: AiChangeJudge | undefined }
) =>
  Effect.gen(function* () {
    const reach = yield* aiReachOf(app, session)
    if (yield* aiChangesNothingFor(asked.judge, session)) {
      return { reach, access: 'read-only' as const }
    }
    const currentAccess = yield* standingAccessOf(session.userId, asked.clientId)
    return {
      reach,
      access: 'ask' as const,
      ...(currentAccess === undefined ? {} : { currentAccess }),
    }
    // A failed read is a defect: on a page, the error boundary answers it.
  }).pipe(Effect.orDie)

/** Whether the account holds no role the app grants, the one the AI tools refuse outright (while mounted). */
const hasNothingToShare = (app: App, session: SessionInfo, env: ProcessEnvShape): boolean =>
  mcpHttpToolsMountedIn(env) && toGrantingRole(session.role, app) === NO_GRANT_ROLE

/** The notice that replaces Allow for an account with nothing to share, with a way back that denies. */
const noAccessPage = (
  c: Context,
  app: App,
  input: {
    readonly session: SessionInfo
    readonly clientName: string | undefined
    readonly oauthQuery: string
    readonly loginPage: string
  }
): Response => {
  const lang = app.languages?.default ?? 'en'
  const name = input.clientName ?? consentWords(app, lang)('oauthConsent.unnamedClient')
  return failurePageResponse(c, app, {
    reason: 'no-access',
    status: 200,
    values: { email: input.session.email ?? '', client: name },
    back: { client: name, oauthQuery: input.oauthQuery, loginPage: input.loginPage },
  })
}

/** The page tier's session reader did not answer. */
class ConsentSessionReadError extends Data.TaggedError('ConsentSessionReadError')<{
  readonly cause: unknown
}> {}

/** The client as the consent screen names it: its name as every screen shows it, and who vouches for it. */
const consentClientOf = (client: OAuthClientRecord) => ({
  name: displayedClientName(client.name),
  redirectUris: client.redirectUris,
  identifiedBy: identifyingHost(client),
})

/**
 * What the screen says of her organisations and of what the client may do, in
 * an app serving several, judged in the one it speaks of; of the account as a
 * whole elsewhere. `undefined` when the page asked of one that is not hers.
 */
const grantOf = (
  app: App,
  session: SessionInfo,
  asked: {
    readonly clientId: string
    readonly judge: AiChangeJudge | undefined
    readonly organization: string | undefined
  }
) =>
  Effect.gen(function* () {
    const hers = yield* Effect.orDie(consentOrganizationsOf(app, session, asked.organization))
    if (hers === 'unknown') return undefined
    const judged = Effect.map(reachAndAccessOf(app, session, asked), ({ reach, ...access }) => ({
      ...reachField(reach),
      ...access,
    }))
    if (hers === undefined) return yield* judged
    const { organizations, shown } = hers
    return shown === undefined
      ? { organizations }
      : {
          organizations,
          shownOrganization: shown.id,
          ...(yield* judged.pipe(withinReach(reachApprovedFor(app, session.userId, shown)))),
        }
  })

/** The session reader's failure is a defect: on a page, the error boundary answers it. */
const readConsentSession = (
  getSession: (headers: Headers) => Promise<SessionInfo | undefined>,
  headers: Headers
) =>
  Effect.orDie(
    Effect.tryPromise({
      try: () => getSession(headers),
      catch: (cause) => new ConsentSessionReadError({ cause }),
    })
  )

/**
 * The client the screen may show, or `undefined`: unknown, disabled, or with
 * no registered redirect URI. A client with no address to show is refused, the
 * address being the whole security property of this screen.
 *
 * A database failure answers exactly like a miss. A 500 that a valid client_id
 * does not produce would turn this page into an oracle for whether a guessed
 * client_id exists, which is why the failure is mapped to `undefined` here
 * rather than allowed to reach the error handler.
 */
const lookUpShownClient = (clientId: string) =>
  findOAuthServerClient(clientId).pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() => logError('[oauth-consent] client lookup failed', cause))
    ),
    // effect-swallow: see the comment above — the 404 IS the security
    // property here, so the failure may not reach the error handler. The
    // cause is logged on the way past (E6).
    Effect.orElseSucceed((): OAuthClientRecord | undefined => undefined),
    Effect.map((client) =>
      client === undefined || client.disabled || client.redirectUris.length === 0
        ? undefined
        : client
    )
  )

/** The consent screen for one request, as one program. */
const consentResponse = (
  c: Context,
  app: App,
  input: {
    readonly getSession: (headers: Headers) => Promise<SessionInfo | undefined>
    readonly loginPage: string
    readonly judge: AiChangeJudge | undefined
  }
) =>
  Effect.gen(function* () {
    const { getSession, loginPage } = input
    // The session check comes FIRST, before the client_id is even read: a
    // visitor, or a key, gets the same redirect whatever the query names.
    const session = personOnPage(yield* readConsentSession(getSession, c.req.raw.headers))
    if (session === undefined) return c.redirect(signInRedirectFor(c.req.url, loginPage), 302)

    const clientId = c.req.query('client_id')
    if (clientId === undefined || clientId.length === 0) return yield* answerNotFound(c)

    const client = yield* lookUpShownClient(clientId)
    if (client === undefined) return yield* answerNotFound(c)

    // Forwarded verbatim: Better Auth signs this query and re-reads it at
    // `POST /oauth2/consent`, so rebuilding it would invalidate the signature.
    const oauthQuery = new URL(c.req.url).search.replace(/^\?/, '')
    const lang = app.languages?.default ?? 'en'
    // An account with no role the app grants has nothing the AI tools would let
    // the client use: it is told so, and can only go back, which denies.
    if (hasNothingToShare(app, session, yield* ProcessEnv)) {
      const clientName = displayedClientName(client.name)
      return noAccessPage(c, app, { session, clientName, oauthQuery, loginPage })
    }
    const scopes = (c.req.query('scope') ?? '').split(' ').filter((scope) => scope.length > 0)
    const grant = yield* grantOf(app, session, {
      clientId,
      judge: input.judge,
      organization: c.req.header(CONSENT_ORGANIZATION_HEADER),
    })
    if (grant === undefined) return yield* answerNotFound(c)

    return c.html(
      renderOAuthConsentDocument(
        consentClientOf(client),
        {
          scopes,
          oauthQuery,
          loginPage,
          account: consentAccountOf(app, session),
          ...grant,
        },
        { appName: app.name, lang, word: consentWords(app, lang), colors: consentColors(app) }
      ),
      200,
      {
        // Never cached anywhere: the page is bound to one in-flight
        // authorization request and its signed query expires.
        'Cache-Control': 'no-store',
        'X-Robots-Tag': 'noindex, nofollow',
      }
    )
  })

/**
 * Setup the OAuth consent screen.
 *
 * @param honoApp - Hono application instance.
 * @param app - Decoded app configuration.
 * @param getSession - the page tier's session reader (same binding checks as the API).
 * @param judge - whether the AI tools let an account change nothing (absent: none served).
 * @returns The Hono app with the consent screen chained (unchanged without auth).
 */
export function setupOauthConsentRoutes(
  honoApp: Readonly<Hono>,
  app: App,
  getSession: ((headers: Headers) => Promise<SessionInfo | undefined>) | undefined,
  judge?: AiChangeJudge
): Readonly<Hono> {
  if (!app.auth || getSession === undefined) return honoApp
  const loginPage = loginPageOf(app.auth)

  return honoApp.get('/oauth/consent', (c) =>
    runHandlerEffect(c, consentResponse(c, app, { getSession, loginPage, judge }))
  )
}
