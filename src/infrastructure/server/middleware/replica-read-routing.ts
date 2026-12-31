/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { getCookie } from 'hono/cookie'
import { parseDatabaseDialectConfig } from '@/domain/models/process-env/database/database-dialect'
import { parseDatabaseReplicaSettings } from '@/domain/models/process-env/database/database-replica-settings'
import { resolveAuthSecret } from '@/infrastructure/auth/auth-secret'
import { trackRequestReads } from '@/infrastructure/database/drizzle/read-routing'
import { logWarning } from '@/infrastructure/logging/logger'
import { isTransportRelaxed } from '@/infrastructure/process/security-posture'
import {
  READ_AFTER_COOKIE,
  READ_AFTER_HEADER,
  SECURE_READ_AFTER_COOKIE,
  isValidReadAfterMarker,
  issueReadAfterMarker,
  sessionTokenOfCookieHeader,
  sessionTokenOfSetCookies,
} from './read-after-marker'
import type { Context, MiddlewareHandler } from 'hono'

/**
 * Which requests may read a read replica, and the read-your-writes marker.
 * Mounted only when `DATABASE_READ_REPLICA_URLS` names replicas on PostgreSQL;
 * otherwise a pass-through.
 *
 * - A `GET` or `HEAD` reads a healthy replica unless its path is under
 *   `/api/auth/` or `/api/admin/` (sign-in, the session, the console's
 *   integrity reads), or starts an automation run (`/api/automations/`,
 *   `/fn/`: a run reads the primary), or it presents a valid marker of its own
 *   session. Even then, only its read-only statements that decide no access
 *   leave the primary (`replica-pool.ts`), and only until the request writes.
 * - A request of any method that wrote to the database and succeeded is
 *   answered with the marker, as an `HttpOnly` cookie and in the
 *   `Sovrium-Read-After` header, so its caller reads the primary for
 *   `DATABASE_READ_YOUR_WRITES_SECONDS`: signing up, signing in and accepting
 *   an invitation included. A request that wrote nothing gets none. The marker
 *   is bound to the session the answer leaves the caller with.
 */

/** The paths whose reads always stay on the primary. */
const PRIMARY_ONLY_PREFIXES = ['/api/auth', '/api/admin', '/api/automations', '/fn'] as const

const isUnder = (path: string, prefix: string): boolean =>
  path === prefix || path.startsWith(`${prefix}/`)

/** Whether a request of this method and path may read a replica, before its marker is read. */
export const mayReadReplica = (method: string, path: string): boolean =>
  (method === 'GET' || method === 'HEAD') &&
  !PRIMARY_ONLY_PREFIXES.some((prefix) => isUnder(path, prefix))

const passThrough: MiddlewareHandler = async (_c, next) => next()

/** The marker's cookie on this posture: a `__Host-` one on a secure posture. */
const markerCookieName = (): string =>
  isTransportRelaxed() ? READ_AFTER_COOKIE : SECURE_READ_AFTER_COOKIE

/** The marker the caller presents: the header first (a client keeping no cookies), else the cookie. */
const presentedMarker = (c: Context): string | undefined =>
  c.req.header(READ_AFTER_HEADER) ?? getCookie(c, markerCookieName())

/** The session the answer leaves the caller with: a new one it sets, else the request's own. */
const answeredSession = (c: Context): string | undefined => {
  const set = sessionTokenOfSetCookies(c.res.headers.getSetCookie())
  return set ?? sessionTokenOfCookieHeader(c.req.header('cookie'))
}

/** Answer a successful write with a fresh marker. A response whose headers are frozen keeps none. */
const stampMarker = (c: Context, windowSeconds: number): void => {
  const marker = issueReadAfterMarker(
    resolveAuthSecret(),
    Date.now() / 1000,
    windowSeconds,
    answeredSession(c)
  )
  const secure = isTransportRelaxed() ? '' : '; Secure'
  try {
    c.res.headers.append(
      'Set-Cookie',
      `${markerCookieName()}=${marker}; Max-Age=${String(windowSeconds)}; Path=/; HttpOnly; SameSite=Lax${secure}`
    )
    c.res.headers.set(READ_AFTER_HEADER, marker)
  } catch (cause) {
    logWarning('[database] a write answer could not carry the read-your-writes marker', {
      reason: String(cause),
    })
  }
}

/**
 * The middleware for the environment `env`: the routing above when it names
 * read replicas on PostgreSQL, else a pass-through.
 */
export const replicaReadRoutingMiddleware = (
  env: Readonly<Record<string, string | undefined>>
): MiddlewareHandler => {
  const parsed = parseDatabaseReplicaSettings(env)
  if (!parsed.ok || parsed.settings.replicaUrls.length === 0) return passThrough
  if (parseDatabaseDialectConfig(env).dialect !== 'postgres') return passThrough
  const windowSeconds = parsed.settings.readYourWritesSeconds
  return async (c, next) => {
    const readsReplica =
      mayReadReplica(c.req.method, c.req.path) &&
      !isValidReadAfterMarker(
        presentedMarker(c),
        resolveAuthSecret(),
        Date.now() / 1000,
        sessionTokenOfCookieHeader(c.req.header('cookie'))
      )
    const { wrote } = await trackRequestReads(readsReplica, () => next())
    if (wrote && c.res.status < 400) stampMarker(c, windowSeconds)
  }
}
