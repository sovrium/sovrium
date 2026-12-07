/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * THE account gate: the one place a signed-in account's standing is judged
 * against the app's access rules, for every surface at once — the pages, the
 * operator console, `/api/*` (Better Auth's own routes included) and `/mcp`.
 *
 * Mounted by the composition root ahead of every route, so a page, an API
 * route, an API key, a realtime handshake and the MCP endpoint cannot disagree
 * about it. It resolves the credential once, through the same `getSession`
 * every route calls (a session cookie or an `x-api-key`), and reads the
 * account as it is stored now. Three rules, in this order:
 *
 * 1. Network access (`auth.networkAccess`): from an address the account's
 *    rules do not allow on the request's surface, the credential is DROPPED
 *    from the request (its auth cookies, `x-api-key` and `Authorization`), so
 *    every route behind answers exactly as it answers a request that carried
 *    none, and nothing tells the holder of a stolen credential it is valid.
 * 2. Allowed email domains (`auth.allowedEmailDomains`): an account whose email
 *    is outside the list, or was never proved, has its credential DROPPED the
 *    same way, from any address, so a session, an API key and a realtime
 *    handshake made before the list existed are answered as the same request
 *    carrying none.
 * 3. Compulsory two-factor enrolment (`auth.twoFactor.required`): an account in
 *    scope with no confirmed second factor keeps only the session read,
 *    sign-out, sign-in and sign-up, the enrolment routes and the enrolment page
 *    with its assets. Any other API request answers the canonical 404; any
 *    other page, console included, redirects to the enrolment page.
 *
 * On every request of an app with auth it writes the client address into
 * {@link CLIENT_ADDRESS_HEADER}, after deleting any copy the client sent: the
 * one header Better Auth reads a session's address from, and the one its
 * sign-in guard and security events read.
 *
 * An app that declares none of the three rules gets only that stamp. A request
 * carrying no credential is passed through after it: it has no account to
 * judge. So is a static asset outside the API and the console, which reads
 * none.
 *
 * One credential is out of its reach: an OAuth access token, which
 * `getSession` does not resolve. `/mcp` and the OAuth profile endpoint
 * (`/api/auth/oauth2/userinfo`) apply the same two rules to it once the
 * provider has verified it (`runtime/oauth-caller-standing.ts`).
 *
 * Two paths are deliberately not judged: an approval email's decision link
 * ({@link APPROVAL_EMAIL_PATH}), every method, and an access request's
 * ({@link ACCESS_REQUEST_EMAIL_PATH}), for `GET` and `POST` only, each matched
 * exactly ({@link isUnjudgedDecisionLink}). A token
 * names its recipient, and the link answers for her, never for whatever
 * session the browser beside it holds; the decision use-case judges the
 * RECIPIENT against both rules, with the client address it is handed.
 */

import { APPROVAL_EMAIL_PATH } from '@/application/use-cases/automations/approval-email'
import { ACCESS_REQUEST_EMAIL_PATH } from '@/domain/models/app/auth/access-requests-service'
import {
  accountStandsInAllowedDomains,
  restrictsEmailDomains,
} from '@/domain/models/app/auth/allowed-email-domains-service'
import {
  CLIENT_ADDRESS_HEADER,
  networkAllows,
  networkRulesOf,
} from '@/domain/models/app/auth/network-access-service'
import { withoutAuthCookies } from '@/domain/models/app/auth/session-cookie'
import {
  ENROLMENT_AUTH_PATHS,
  isEnrolPagePath,
  mustEnrol,
  twoFactorRequirementOf,
} from '@/domain/models/app/auth/two-factor-requirement-service'
import { getSupportedLanguageCodes } from '@/domain/models/app/languages/language-detection'
import { logDebug, logError } from '@/infrastructure/logging/logger'
import { notFound } from '@/presentation/api/runtime/auth-helpers'
import { getRequestClientIp } from './client-ip'
import { carriesCredential } from './request-credential'
import { isApiSurfacePath, isConsolePath, isStaticAssetPath, surfacesOf } from './request-surface'
import type { App } from '@/domain/models/app'
import type { NetworkAccessRule } from '@/domain/models/app/auth/network-access'
import type { TwoFactorRequirement } from '@/domain/models/app/auth/two-factor'
import type { Context, MiddlewareHandler } from 'hono'

/** The subset of the Better Auth instance the gate reads. */
interface SessionResolver {
  readonly api: {
    readonly getSession: (options: { readonly headers: Headers }) => Promise<unknown>
  }
}

/** The account a resolved session names, as the stored row holds it. */
interface GateAccount {
  readonly id: string
  readonly email?: string | null
  readonly emailVerified?: boolean | null
  readonly role?: string | null
  readonly twoFactorEnabled?: boolean | null
}

/**
 * Remove the credential from the request in place: the auth cookies (every
 * other cookie kept), `x-api-key` and `Authorization`. Every route reads the
 * request's own headers, so from here on the request carries none.
 */
const dropCredential = (c: Context): void => {
  const { headers } = c.req.raw
  const cookies = withoutAuthCookies(headers.get('cookie') ?? undefined)
  if (cookies === undefined) headers.delete('cookie')
  else headers.set('cookie', cookies)
  headers.delete('x-api-key')
  headers.delete('authorization')
}

/** Whether the account may use every surface of this path from the client address. */
const allowedHere = (
  rules: readonly NetworkAccessRule[],
  account: GateAccount,
  surfaces: readonly ReturnType<typeof surfacesOf>[number][],
  address: string
): boolean => surfaces.every((surface) => networkAllows(rules, account.role, surface, address))

/**
 * Write the client address for Better Auth, after deleting any copy the client
 * sent, so the header holds only what this server decided.
 */
export const stampClientAddress = (c: Context): void => {
  c.req.raw.headers.delete(CLIENT_ADDRESS_HEADER)
  c.req.raw.headers.set(CLIENT_ADDRESS_HEADER, getRequestClientIp(c))
}

/** Everything the gate reads, supplied by the composition root. */
export interface AccountGateInputs {
  readonly app: App
  readonly authInstance: SessionResolver | undefined
  /** The paths the operator console is mounted at (`/_admin`). */
  readonly consoleBasePaths: readonly string[]
  /**
   * Set when the operator streams security events: the gate tells this
   * callback of each credential a network rule ignored.
   */
  readonly refusedHere?: ((event: NetworkRefusal) => void) | undefined
}

/** A credential a network rule ignored, as the security-event stream receives it. */
export interface NetworkRefusal {
  readonly name: 'auth.network.refused'
  readonly outcome: 'failure'
  readonly userId: string
  readonly email: string | null | undefined
  readonly role: string | null | undefined
  readonly clientAddress: string
  readonly userAgent: string | undefined
  readonly surface: string | undefined
}

/**
 * The event for a credential a network rule ignored on `surface`: the account,
 * the client address, the user agent and the surface, never the credential.
 * The account gate builds it for a session or an API key, and `/mcp` and the
 * OAuth profile endpoint for an OAuth access token
 * (`runtime/oauth-caller-standing.ts`).
 */
export const networkRefusalOf = (
  c: Context,
  account: Pick<GateAccount, 'id' | 'email' | 'role'>,
  surface: string | undefined
): NetworkRefusal => ({
  name: 'auth.network.refused',
  outcome: 'failure',
  userId: account.id,
  email: account.email,
  role: account.role,
  clientAddress: getRequestClientIp(c),
  userAgent: c.req.header('user-agent'),
  surface,
})

/** The account a session envelope names, or `undefined`. */
const accountOf = (result: unknown): GateAccount | undefined => {
  if (typeof result !== 'object' || result === null || !('user' in result)) return undefined
  const { user } = result as { readonly user?: unknown }
  if (typeof user !== 'object' || user === null) return undefined
  const { id } = user as { readonly id?: unknown }
  return typeof id === 'string' && id !== '' ? (user as GateAccount) : undefined
}

/**
 * Whether a path is a static asset the gate passes without judging its
 * credential. Never on the API or the console, whatever the path ends with: a
 * route there can end in a file name (a bucket file, `report.png`) and answer
 * data for the credential it carries.
 */
const isUnjudgedAsset = (path: string, consoleBasePaths: readonly string[]): boolean =>
  isStaticAssetPath(path) && !isApiSurfacePath(path) && !isConsolePath(path, consoleBasePaths)

/**
 * The answer for an account that must still enrol, or `undefined` to let the
 * request through: the enrolment routes, the enrolment page and static assets
 * pass; any other API request is the canonical 404; any other page redirects
 * to the enrolment page (303 for a non-GET, so the browser follows with a GET).
 */
const answerHeldForEnrolment = (
  c: Context,
  requirement: TwoFactorRequirement,
  languageCodes: readonly string[],
  consoleBasePaths: readonly string[]
): Response | undefined => {
  const { path } = c.req
  if (isApiSurfacePath(path)) {
    return ENROLMENT_AUTH_PATHS.has(path) ? undefined : notFound(c, 'Not Found')
  }
  if (
    isUnjudgedAsset(path, consoleBasePaths) ||
    isEnrolPagePath(requirement.enrolPage, path, languageCodes)
  ) {
    return undefined
  }
  const { method } = c.req
  return c.redirect(requirement.enrolPage, method === 'GET' || method === 'HEAD' ? 302 : 303)
}

/**
 * Resolve the account a credentialed request names. A lookup that throws
 * (a database blip, a key whose owner is banned) is logged and FAILS CLOSED:
 * the credential is dropped, so the request goes on carrying none. Passing it
 * on instead would let the routes behind resolve it again, and a lookup that
 * succeeds there would act from where the gate could not judge it.
 */
const resolveAccount = async (
  c: Context,
  authInstance: SessionResolver
): Promise<GateAccount | undefined> => {
  try {
    return accountOf(await authInstance.api.getSession({ headers: c.req.raw.headers }))
  } catch (error) {
    logError('[account-gate] session lookup failed; the credential is ignored', error)
    dropCredential(c)
    return undefined
  }
}

/**
 * The account the request may act as here: the resolved one, unless its
 * network rules do not allow the client address on every surface of the path,
 * in which case the credential is dropped from the request and no account is.
 */
const admitFromHere = (
  c: Context,
  resolved: GateAccount | undefined,
  rules: readonly NetworkAccessRule[],
  { consoleBasePaths, refusedHere }: Pick<AccountGateInputs, 'consoleBasePaths' | 'refusedHere'>
): GateAccount | undefined => {
  if (resolved === undefined || rules.length === 0) return resolved
  const surfaces = surfacesOf(c.req.path, consoleBasePaths)
  if (allowedHere(rules, resolved, surfaces, getRequestClientIp(c))) return resolved
  logDebug('[account-gate] credential ignored outside its networks', { path: c.req.path })
  refusedHere?.(networkRefusalOf(c, resolved, surfaces[0]))
  dropCredential(c)
  return undefined
}

/**
 * The account, unless the app keeps its accounts to listed email domains and
 * this one's address is outside them or was never proved: then the credential
 * is dropped from the request and no account is.
 */
const admitDomain = (
  c: Context,
  resolved: GateAccount | undefined,
  app: App
): GateAccount | undefined => {
  if (resolved === undefined || accountStandsInAllowedDomains(app.auth, resolved)) return resolved
  logDebug('[account-gate] credential ignored: its account is not a proved listed one', {
    path: c.req.path,
  })
  dropCredential(c)
  return undefined
}

/**
 * Whether the request is a decision link the gate leaves to its use-case: the
 * approval email's, every method, and the access request's, its preview
 * (`GET`) and its confirmation (`POST`) only.
 */
export const isUnjudgedDecisionLink = (method: string, path: string): boolean =>
  path === APPROVAL_EMAIL_PATH ||
  (path === ACCESS_REQUEST_EMAIL_PATH && (method === 'GET' || method === 'POST'))

/** The stamp alone, for an app with auth that declares no rule the gate enforces. */
const stampOnly: MiddlewareHandler = async (c, next) => {
  stampClientAddress(c)
  await next()
}

/**
 * The gate for this app, or `undefined` when it has no auth (then nothing is
 * mounted). An app with auth and no rule gets only the address stamp.
 */
export const accountGateFor = (inputs: AccountGateInputs): MiddlewareHandler | undefined => {
  const { app, authInstance, consoleBasePaths, refusedHere } = inputs
  if (authInstance === undefined) return undefined
  const requirement = twoFactorRequirementOf(app.auth)
  const rules = networkRulesOf(app.auth)
  if (requirement === undefined && rules.length === 0 && !restrictsEmailDomains(app.auth)) {
    return stampOnly
  }
  const languageCodes = getSupportedLanguageCodes(app)
  return async (c, next) => {
    stampClientAddress(c)
    if (
      !carriesCredential(c) ||
      isUnjudgedAsset(c.req.path, consoleBasePaths) ||
      isUnjudgedDecisionLink(c.req.method, c.req.path)
    ) {
      await next()
      return undefined
    }
    const resolved = await resolveAccount(c, authInstance)
    const account = admitFromHere(c, admitDomain(c, resolved, app), rules, {
      consoleBasePaths,
      refusedHere,
    })
    if (requirement !== undefined && account !== undefined && mustEnrol(app.auth, account)) {
      const held = answerHeldForEnrolment(c, requirement, languageCodes, consoleBasePaths)
      if (held !== undefined) return held
    }
    await next()
    return undefined
  }
}
