/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Under an idle timeout, the use of a session opened with "don't remember me"
 * is recorded like any other's.
 *
 * The auth library never refreshes such a session on a read (it keeps it a
 * browser-session cookie by not touching it at all), so under `idleTimeout`
 * its last use would stay its sign-in and it would end while in use. Here,
 * after a session read that answered signed in, its row's `updatedAt` (and
 * its expiry, as the library's own refresh moves it) is written at most once a
 * minute, exactly as the library records any other session's use. The cookie
 * is left as it is: "don't remember me" keeps its meaning, the cookie ends when
 * the browser closes. Without an idle timeout nothing is written.
 */

import {
  sessionLimitsOf,
  USE_RECORD_INTERVAL_SECONDS,
} from '@/domain/models/app/auth/session-limits-service'
import type { AuthMiddlewareCtx } from './hook-context'
import type { Auth } from '@/domain/models/app/auth'

/** The session a read answered, when it answered one. */
interface AnsweredSession {
  readonly token: string
  readonly updatedAt: Date
}

/** The session the endpoint returned, whether a value or a `Response`. */
const answeredSession = async (returned: unknown): Promise<AnsweredSession | undefined> => {
  const body: unknown =
    returned instanceof Response
      ? returned.ok
        ? await returned
            .clone()
            .json()
            .catch(() => undefined)
        : undefined
      : returned
  const session = (body as { readonly session?: Record<string, unknown> } | null | undefined)
    ?.session
  const token = session?.['token']
  const updatedAt = session?.['updatedAt']
  if (typeof token !== 'string' || updatedAt === undefined || updatedAt === null) return undefined
  return { token, updatedAt: new Date(updatedAt as string) }
}

/** Whether the request carries the auth library's signed "don't remember me" cookie. */
const holdsDontRememberMe = async (ctx: AuthMiddlewareCtx): Promise<boolean> => {
  const marker = await ctx.getSignedCookie(
    ctx.context.authCookies.dontRememberToken.name,
    ctx.context.secret
  )
  return typeof marker === 'string' && marker !== ''
}

/**
 * The `after` hook: record the use of a "don't remember me" session a read
 * answered, under an idle timeout, at most once a minute.
 */
export const recordDontRememberMeUse = async (
  ctx: AuthMiddlewareCtx,
  authConfig: Auth | undefined,
  now: () => number = Date.now
): Promise<void> => {
  if (ctx.path !== '/get-session' || sessionLimitsOf(authConfig, undefined)?.idleMs === undefined)
    return
  // A read asked not to refresh is not a use, as the library reads it.
  if ((ctx.query as { readonly disableRefresh?: unknown } | undefined)?.disableRefresh) return
  const session = await answeredSession(ctx.context.returned)
  if (session === undefined || !(await holdsDontRememberMe(ctx))) return
  if (now() - session.updatedAt.getTime() < USE_RECORD_INTERVAL_SECONDS * 1000) return
  await ctx.context.internalAdapter.updateSession(session.token, {
    updatedAt: new Date(now()),
    expiresAt: new Date(now() + ctx.context.sessionConfig.expiresIn * 1000),
  })
}
