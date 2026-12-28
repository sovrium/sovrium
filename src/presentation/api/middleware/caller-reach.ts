/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { wholeAppIsWithheld } from '@/application/use-cases/admin/whole-app-read'
import {
  resolveCallerReach,
  resolveOpenCallerReach,
} from '@/application/use-cases/tables/caller-reach'
import {
  callerOfSession,
  NEUTRAL_REACH,
  reachKeyOf,
  reachOfSession,
  type ReachCaller,
  type ReachSurface,
} from '@/domain/models/app/auth/organization-reach-service'
import { servesOrganizations } from '@/domain/models/app/auth/organizations-service'
import { logError } from '@/infrastructure/logging/logger'
import {
  publishedReach,
  publishReach,
  runDomainPromise,
  servedAppOf,
  type ServedApp,
} from '@/infrastructure/logging/request-effect'
import { getSessionContext } from '@/presentation/api/runtime/context-helpers'
import type { HonoAppConfig } from '@/application/ports/contracts/hono-app-config'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { Context } from 'hono'

/**
 * Whose records a request reaches, said once, where its caller is resolved, in
 * an app serving several customer organisations (`auth.organizations`).
 *
 * Until then the request reaches no record at all (`domainContextMiddleware`),
 * so a route that resolves nobody, and a resolution that fails, answer nothing
 * rather than everything. An app serving no organisations asks nothing here.
 */

/**
 * The addresses a program asks for what the console shows or changes, and
 * administers the whole app with: the console's API family, and the addresses
 * outside it an administrator alone is answered on.
 */
const CONSOLE_API = ['/api/admin', '/api/connections', '/api/analytics', '/api/ai/rag/rebuild']

/** Whether `path` is one of the console's own: a page of a mount, or one of {@link CONSOLE_API}. */
const belongsToConsole = (path: string, consolePaths: readonly string[]): boolean =>
  [...consolePaths, ...CONSOLE_API].some((base) => path === base || path.startsWith(`${base}/`))

/** The page a request says it was sent from, on this very origin. */
const sentFrom = (c: Context): string | undefined => {
  const referer = c.req.header('referer')
  if (referer === undefined || !URL.canParse(referer)) return undefined
  const page = new URL(referer)
  const { host } = new URL(c.req.url)
  return page.host === (c.req.header('host') ?? host) ? page.pathname : undefined
}

/**
 * Where a request comes from: the operator's console when it is one of the
 * console's own paths, or a read one of its pages makes. Only an administrator
 * is answered differently for it, and only with what the console shows her
 * anyway, so the page a request names is taken at its word.
 */
const surfaceOf = (c: Context, { consolePaths }: ServedApp): ReachSurface => {
  const page = sentFrom(c)
  return belongsToConsole(c.req.path, consolePaths) ||
    (page !== undefined && belongsToConsole(page, consolePaths))
    ? 'console'
    : 'app'
}

/** Say whose records the caller of an API request reaches. */
export const publishCallerReach = async (
  c: Context,
  caller: ReachCaller | undefined
): Promise<void> => {
  const served = servedAppOf(c)
  if (caller === undefined || served?.app === undefined || !servesOrganizations(served.app)) return
  const reach = resolveCallerReach(served.app, caller, surfaceOf(c, served))
  try {
    publishReach(c, await runDomainPromise(c, reach))
  } catch (error) {
    logError('[AUTH] The organisation of a caller could not be read; reaching no record', error)
  }
}

/** {@link publishCallerReach} for the caller the request's own session, or its key, names. */
export const publishSessionReach = (c: Context): Promise<void> => {
  const session = getSessionContext(c)
  return publishCallerReach(c, session && callerOfSession(session.userId, session))
}

/**
 * Whether the request carries a key naming one organisation: it is answered with
 * what is of that one, never with what serves the whole app, nor with what is
 * about its owner herself, who may belong to several. A person signed in, and a
 * key naming none, are judged as they would be in an app serving no organisation.
 */
export const isKeyOfOneOrganization = (
  c: Context
): Effect.Effect<boolean, never, OrganizationBoundary> =>
  getSessionContext(c)?.apiKeyScope?.organization === undefined
    ? Effect.succeed(false)
    : wholeAppIsWithheld

/**
 * Whether a change to what serves the whole app is refused to the request
 * ({@link isKeyOfOneOrganization}): anyone else is judged on a role alone, which
 * may edit operations without being an administrator's.
 */
export const sharedChangeIsWithheld = (
  c: Context
): Effect.Effect<boolean, never, OrganizationBoundary> => isKeyOfOneOrganization(c)

/**
 * Whether the holder of a live connection still works where it was opened: in
 * the same organisation, with the same role there. Everything it is judged on
 * is read afresh (the organisation her session names now, her membership, her
 * role in the app), since a connection outlives the request that resolved
 * them. A reading that fails says no. `undefined` in an app serving no
 * organisations: nothing to judge, and no statement.
 */
export const organizationHeldSince = (
  c: Context,
  session: Readonly<UserSession>
): (() => Promise<boolean>) | undefined => {
  const served = servedAppOf(c)
  const app = served?.app
  if (served === undefined || app === undefined || !servesOrganizations(app)) return undefined
  const opened = reachKeyOf(publishedReach(c) ?? NEUTRAL_REACH)
  const now = resolveOpenCallerReach(
    app,
    { ...callerOfSession(session.userId, session), sessionId: session.id },
    surfaceOf(c, served)
  )
  return () =>
    runDomainPromise(c, now).then(
      (reach) => reachKeyOf(reach) === opened,
      (error: unknown) => {
        logError('[realtime] whose records a connection reaches could not be read; it ends', error)
        return false
      }
    )
}

/** Say whose records the page `c` asks for is drawn from: its reader's, on the surface it belongs to. */
const publishPageReach = (
  c: Context,
  session: SessionInfo | undefined,
  surface: ReachSurface
): void => {
  const served = servedAppOf(c)
  if (served?.app === undefined || !servesOrganizations(served.app)) return
  publishReach(c, reachOfSession(served.app, session, surface))
}

/** The session a page is drawn for, as `config` reads it, and with it whose records it is drawn from. */
export const readPageSession = async (
  config: Pick<HonoAppConfig, 'getSession'>,
  c: Context,
  surface: ReachSurface
): Promise<SessionInfo | undefined> => {
  const session = await config.getSession?.(c.req.raw.headers)
  publishPageReach(c, session, surface)
  return session
}
