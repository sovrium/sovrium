/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The auth half of the page render gate: who the caller is, what the app's
 * `auth` block actually configures, and where a request is sent before
 * anything renders.
 *
 * Four concerns that share one question — "does this request get this page,
 * and as whom?" — and therefore one file:
 *
 *  - the `user_access` role overlay, which decides what the session IS;
 *  - the two strip passes, which remove auth affordances the app never
 *    configured (an unconfigured OAuth button is a dead end, not a feature);
 *  - the access-decision translation, which turns a `checkPageAccess` verdict
 *    into a render result;
 *  - the two pre-render redirects, which answer the request without rendering.
 *
 * Split from its CRUD sibling (`page-crud-gating.tsx`) because the two read
 * different declarations and together exceeded the tree's file ceiling.
 */

import { authorizeResumePath } from '@/domain/models/app/auth/authorize-resume-service'
import { loginPageOf } from '@/domain/models/app/auth/login-page-service'
import {
  isOauthSignInProviderOn,
  isSocialProviderOn,
  type PlatformSignIn,
  type SocialProviderEnv,
} from '@/domain/models/app/auth/sso/social-provider-service'
import { resolveLandingPath } from '@/domain/models/app/pages/landing-resolver'
import {
  FIRST_PAGE,
  isLandingForNoOrganization,
} from '@/domain/models/app/pages/page-opened-next-service'
import { isCapabilityMet, passwordResetRequestPath } from '@/domain/models/app/pages/page-requires'
import {
  parsePlatformSso,
  PLATFORM_SSO_PROVIDER_ID,
} from '@/domain/models/process-env/platform-sso'
import { renderEnv } from '@/presentation/render/page/render-env'
import { servingMountHref } from '@/presentation/render/resolve/auth-form-facts-stamp'
import {
  componentField,
  entryAsComponent,
  keyOf,
  rewriteComponent,
  type ComponentEntry,
} from '@/presentation/render/resolve/component-rewrite'
import { resolveFirstObjectRedirect } from '@/presentation/render/resolve/first-object-redirect-resolver'
import { hideComponent } from './page-crud-gating'
import type { ReadEndpointRows } from '@/application/ports/services/page-endpoint-reads'
import type { PageRenderResult } from '@/application/ports/services/page-renderer'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { Page } from '@/domain/models/app/pages'
import type { Component } from '@/domain/models/app/pages/components'
import type { AccessDecision } from '@/domain/models/app/pages/page-access-check'
import type { DataSourceDb } from '@/presentation/render/resolve/data-source-contracts'

/**
 * No-op database adapter used when no db dependency is provided.
 * Returns empty results — pages without dataSource bindings are unaffected.
 */
export const noopDb: DataSourceDb = {
  fetchRecords: async () => [],
  countRecords: async () => 0,
  fetchSingleRecord: async () => undefined,
  // Fails closed: no `user_access` reader means no assignments, so an
  // assignment filter matches nothing rather than trusting a cookie.
  fetchUserAssignments: async () => [],
  // Fails closed too: with no reader of the records list, no row is listed.
  readReaderRows: async () => ({ admission: { kind: 'no-row' }, grants: new Map() }),
}

/**
 * [internal ref] / a pages collection spec: overlay user_access roles onto the
 * session. Mirrors `mergeRoles` in `row-level-guard.ts`. Always returns a
 * fresh SessionInfo with `effectiveRoles` populated (deduped union of the
 * Better Auth role + all user_access roles); the original `role` field is
 * preserved so downstream code that keys on it (analytics, etc.) is
 * unaffected. Errors from the db adapter (missing table, etc.) are absorbed
 * — the overlay degrades to "just the Better Auth role" silently.
 */
async function overlayUserAccessRoles(
  session: SessionInfo,
  db: DataSourceDb
): Promise<SessionInfo> {
  if (!db.fetchUserAccessRoles) return session
  const extras = await db.fetchUserAccessRoles(session.userId).catch(() => [] as readonly string[])
  return withAccessRoles(session, extras)
}

/** `session` overlaid with the assignment roles `extras` (itself when there are none). */
export const withAccessRoles = (session: SessionInfo, extras: readonly string[]): SessionInfo =>
  extras.length === 0
    ? session
    : { ...session, effectiveRoles: [...new Set<string>([session.role, ...extras])] }

/**
 * [internal ref] / a pages collection spec: overlay `system.user_access` roles
 * onto the request session before any access check fires, mirroring the
 * table-level Z-3 pattern in `row-level-guard.ts`. A user with Better
 * Auth role `member` but a `user_access` row of `role: 'engineer'`
 * passes a page guard of `access: ['engineer']`. The overlay only fires
 * when both the db adapter AND the session are present so anonymous
 * requests stay on the existing path. Extracted from `renderPageByPath`
 * to keep that function under the max-lines-per-function cap.
 */
export async function resolveOverlayedSession(
  rawSession: SessionInfo | undefined,
  db: DataSourceDb | undefined
): Promise<SessionInfo | undefined> {
  if (!rawSession) return undefined
  return overlayUserAccessRoles(rawSession, db ?? noopDb)
}

// ─── Auth action stripping ──────────────────────────────────────────────────

/**
 * Strips auth actions from form components when auth is not configured.
 * This ensures auth forms render as empty (hidden) when the app has no auth strategies.
 */
export function stripAuthActionsIfUnconfigured(
  components: Page['components'],
  hasAuth: boolean
): Page['components'] {
  if (hasAuth || !components) return components

  return components.map((item) => {
    if ('component' in item || '$ref' in item) return item
    const component = entryAsComponent(item)
    if (keyOf(componentField(component, 'action'), 'type') === 'auth') {
      return hideComponent(component)
    }
    return component
  })
}

/** The sign-in strategies that draw no email field: a passkey, a provider, single sign-on. */
const FIELDLESS_STRATEGIES: ReadonlySet<string> = new Set(['passkey', 'oauth', 'sso'])

/** Whether a node is a sign-in form whose email field a passkey can fill. */
const isEmailSignIn = (component: Component): boolean => {
  const action = componentField(component, 'action')
  const strategy = keyOf(action, 'strategy')
  return (
    keyOf(action, 'type') === 'auth' &&
    (keyOf(action, 'method') ?? 'login') === 'login' &&
    !FIELDLESS_STRATEGIES.has(typeof strategy === 'string' ? strategy : '')
  )
}

/**
 * The address of the app's password-reset request page, under the mount serving
 * it — only while this instance can send mail (the request's resolved `email`
 * runtime capability, the same fact the sign-in refusal reads): a link to a
 * reset page whose email never leaves is a dead end.
 */
function recoveryHrefOf(app: App, canSendMail: boolean): string | undefined {
  if (!canSendMail) return undefined
  const path = passwordResetRequestPath(app)
  return path === undefined ? undefined : servingMountHref(app, path)
}

/**
 * Marks every email sign-in form, at any depth, with what the app around it
 * offers: passkeys, so its email field asks the browser for passkey autofill
 * (`username webauthn`); a password-reset request page and outgoing mail, so
 * its Password label row links there ("Forgot your password?"). The marks ride the action — the
 * auth-form renderer is the one reader — and an app offering neither gets its
 * tree back untouched.
 */
export function markSignInForms(
  components: Page['components'],
  app: App,
  canSendMail: boolean
): Page['components'] {
  const passkeys = isCapabilityMet(app, 'auth.passkeys')
  const recoveryHref = recoveryHrefOf(app, canSendMail)
  if (!components || (!passkeys && recoveryHref === undefined)) return components
  const marks = {
    ...(passkeys && { _passkeyAutofill: true }),
    ...(recoveryHref !== undefined && { _recoveryHref: recoveryHref }),
  }
  const mark = (component: Component): Component => {
    const children = component.children?.map((child: ComponentEntry) =>
      typeof child === 'string' || 'component' in child || '$ref' in child
        ? child
        : mark(entryAsComponent(child))
    )
    const marked = isEmailSignIn(component)
      ? rewriteComponent(component, {
          action: { ...componentField(component, 'action'), ...marks },
        })
      : component
    return children === undefined ? marked : rewriteComponent(marked, { children })
  }
  return components.map((item) =>
    'component' in item || '$ref' in item ? item : mark(entryAsComponent(item))
  )
}

/** What the social sign-in judgement reads: the listed providers, the variables, the platform. */
interface OAuthJudge {
  readonly providers: readonly string[]
  readonly env: SocialProviderEnv
  readonly platform: PlatformSignIn
  readonly specimen: boolean
}

/**
 * Whether a component is a social sign-in, or a connect button, for a provider
 * that draws nothing on this instance (`isOauthSignInProviderOn`): the hosting
 * platform's sign-in while its variables are unset, a provider the `oauth`
 * strategy does not list, or one it lists that is off (its client id or secret
 * unset, empty or only spaces). A connect (`linkAccount`) is judged only for a
 * provider the strategy lists, since it also names identity providers that
 * are not social ones.
 *
 * A design-system specimen reads nothing of the instance, its variables
 * included: it draws the sign-in of every provider the config names (the
 * hosting platform's, or one the strategy lists), whatever is set where it is
 * drawn, and leaves out only one the config could never serve.
 */
function isUnservedSocialProvider(component: Component, judge: OAuthJudge): boolean {
  const { providers, env, platform, specimen } = judge
  const action = componentField(component, 'action')
  if (keyOf(action, 'type') !== 'auth') return false
  const provider = keyOf(action, 'provider')
  if (keyOf(action, 'strategy') === 'oauth') {
    if (typeof provider !== 'string') return true
    return specimen
      ? provider !== platform.id && !providers.includes(provider)
      : !isOauthSignInProviderOn(provider, providers, env, platform)
  }
  return (
    !specimen &&
    keyOf(action, 'method') === 'linkAccount' &&
    typeof provider === 'string' &&
    providers.includes(provider) &&
    !isSocialProviderOn(provider, env)
  )
}

/**
 * Leaves out, at any depth, every social sign-in form whose provider is not
 * served (see {@link isUnservedSocialProvider}): the page ships no button, no
 * label and no endpoint for a sign-in that would answer 404.
 */
export function stripUnconfiguredOAuthForms(
  components: Page['components'],
  app: App,
  env: SocialProviderEnv = renderEnv(),
  specimen = false
): Page['components'] {
  if (!components) return components
  const oauthStrategy = app.auth?.strategies?.find((s) => s.type === 'oauth') as
    { readonly type: 'oauth'; readonly providers: readonly string[] } | undefined
  const providers = oauthStrategy?.providers ?? []
  // The hosting platform's sign-in, by its own variables (a partial set never boots).
  const platform = { id: PLATFORM_SSO_PROVIDER_ID, on: parsePlatformSso(env) !== undefined }
  const judge: OAuthJudge = { providers, env, platform, specimen }
  const strip = (entries: readonly ComponentEntry[]): readonly ComponentEntry[] =>
    entries.flatMap((entry): readonly ComponentEntry[] => {
      if (typeof entry === 'string' || 'component' in entry || '$ref' in entry) return [entry]
      const component = entryAsComponent(entry)
      if (isUnservedSocialProvider(component, judge)) return []
      const { children } = component
      return [
        children === undefined
          ? component
          : rewriteComponent(component, { children: strip(children) }),
      ]
    })
  return strip(components) as Page['components']
}

/**
 * Converts an AccessDecision into a denial result (redirect, error, or undefined for 404).
 * Returns false if the page is allowed (access granted). A denial's redirect is
 * the access rule sending a signed-out visitor to sign in, and says so.
 */
export function toAccessDeniedResult(decision: AccessDecision): PageRenderResult | false {
  if (decision.allowed) return false
  if (decision.action === 'redirect') return { redirect: decision.url, signIn: true }
  if (decision.action === 'error') return { error: decision.message }
  return undefined // 'not-found' → 404
}

/**
 * Resolves the post-login landing redirect for an authenticated session
 * navigating to `auth.landingPath`. Returns a `redirect` result when the
 * resolver picks a different URL, or `undefined` to fall through to normal
 * page rendering (the access guard already bounced anonymous visitors).
 *
 * A target meant for whoever works in no organisation is not hers when she
 * works in one: she goes to the app's first page, and stays on it when it is
 * the landing.
 */
async function resolveLandingRedirect(
  app: App,
  path: string,
  session: SessionInfo | undefined,
  db: DataSourceDb | undefined
): Promise<PageRenderResult | undefined> {
  if (
    session === undefined ||
    app.auth?.landingPath === undefined ||
    app.auth.landingPath !== path
  ) {
    return undefined
  }
  const fetchAssignments = (db ?? noopDb).fetchUserAssignments
  const resolved = await resolveLandingPath(app, session, fetchAssignments)
  const target =
    session.standing?.kind === 'one' && isLandingForNoOrganization(app, resolved)
      ? FIRST_PAGE
      : resolved
  return target === path ? undefined : { redirect: target }
}

/**
 * A signed-in reader opening the sign-in page an application's authorize
 * request sent her to is sent on to the authorize endpoint, which checks the
 * request again and continues it (`authorize-resume-service.ts`). The form is
 * shown when the request asks her to sign in again, or has expired.
 */
function resolveAuthorizeResume(
  app: App,
  path: string,
  session: SessionInfo | undefined,
  requestQuery: Readonly<Record<string, string>> | undefined
): PageRenderResult | undefined {
  // An app without auth draws every page for a visitor, so there is no session here.
  if (session === undefined || path !== loginPageOf(app.auth)) return undefined
  const target = authorizeResumePath(requestQuery, Date.now())
  return target === undefined ? undefined : { redirect: target }
}

/**
 * The redirects decided before a page renders, in precedence order.
 *
 * 0. A signed-in reader on the sign-in page an authorize request sent her to
 *    continues that request.
 * 1. The post-login landing target — it fires only for the configured
 *    `auth.landingPath`, and only after the access guard has already bounced
 *    anonymous visitors.
 * 2. `page.redirectToFirst` — a bare collection path answers with its first
 *    object. Evaluated here, before any rendering, because the whole point is
 *    NOT to render this page. An empty collection resolves nothing and falls
 *    through to the normal render, so the operator sees the page's own empty
 *    state rather than a 302 to a path that does not exist.
 *
 * Returns `undefined` when the request should render normally.
 */
export async function resolvePreRenderRedirect(input: {
  readonly app: App
  readonly path: string
  readonly page: Page
  readonly session: SessionInfo | undefined
  readonly db: DataSourceDb | undefined
  readonly fetchSystemRows?: ReadEndpointRows
  readonly requestQuery?: Readonly<Record<string, string>>
}): Promise<PageRenderResult | undefined> {
  const { app, path, page, session, db, fetchSystemRows } = input
  const resume = resolveAuthorizeResume(app, path, session, input.requestQuery)
  if (resume !== undefined) return resume
  const landing = await resolveLandingRedirect(app, path, session, db)
  if (landing !== undefined) return landing

  const firstObject = await resolveFirstObjectRedirect(page, {
    app,
    session,
    db: db ?? noopDb,
    ...(fetchSystemRows !== undefined ? { fetchSystemRows } : {}),
  })
  return firstObject !== undefined ? { redirect: firstObject } : undefined
}
