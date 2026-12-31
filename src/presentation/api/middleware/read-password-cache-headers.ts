/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The cache headers of an app whose tables declare a `readPassword`.
 *
 * - Every answer the unlock opened (a records read or the export of a table
 *   naming the password, answered to a visitor who is not signed in and
 *   carries its unlock) is `Cache-Control: private, no-store`: neither a
 *   shared cache nor her own browser keeps it. A page drawn for her is already
 *   answered that way by the page cache decision.
 * - Every answer the unlock can change carries `Vary: Cookie`, locked or open:
 *   the reads and the export of a table that declares a `readPassword`, and
 *   every page. A cache that keeps a shared copy then never hands it to a
 *   visitor whose cookie would change it.
 *
 * The feed and the sitemap take no unlock and are left as they are. An app
 * whose tables name no `readPassword` mounts nothing, so its answers keep
 * every header byte for byte.
 */

import { isGuestSession } from '@/domain/models/app/auth/guest-session'
import { readPasswordOfTable } from '@/domain/models/app/auth/read-password-grant-service'
import { getSessionContext } from '@/presentation/api/runtime/context-helpers'
import { unlockedReadPasswordsOf } from './read-password-unlocks'
import type { App } from '@/domain/models/app'
import type { Context, Hono, MiddlewareHandler } from 'hono'

/** `Cache-Control` of an answer a table password opened. */
export const UNLOCKED_READ_CACHE_CONTROL = 'private, no-store'

/** The table a `/api/tables/<name or id>/…` read names, when the app declares it. */
const requestedTable = (c: Context, app: App): NonNullable<App['tables']>[number] | undefined => {
  const key = /^\/api\/tables\/([^/]+)\//.exec(c.req.path)?.[1]
  if (key === undefined) return undefined
  return app.tables?.find((table) => table.name === key || String(table.id ?? '') === key)
}

/** Whether the caller is a visitor who is not signed in (no session, or the guest identity). */
const isSignedOut = (c: Context): boolean => {
  const session = getSessionContext(c)
  return session === undefined || isGuestSession(session.userId)
}

/** Whether the answer is one a cache could keep: a success or a `304` revalidation. */
const isKeepable = (status: number): boolean => (status >= 200 && status < 300) || status === 304

/** Whether the answer is an HTML page. */
const isPage = (c: Context): boolean =>
  (c.res.headers.get('Content-Type') ?? '').includes('text/html')

/** Append `Cookie` to the answer's `Vary`, once. */
const varyOnCookie = (c: Context): void => {
  const vary = c.res.headers.get('Vary') ?? ''
  if (!/(^|,)\s*(cookie|\*)\s*(,|$)/i.test(vary)) c.res.headers.append('Vary', 'Cookie')
}

/** The middleware itself, for an app that declares at least one `readPassword`. */
const readPasswordCacheHeaders =
  (app: App): MiddlewareHandler =>
  async (c, next) => {
    await next()
    if (c.req.method !== 'GET' && c.req.method !== 'HEAD') return
    const table = requestedTable(c, app)
    const password = table === undefined ? undefined : readPasswordOfTable(table, app.tables)
    if (password !== undefined) {
      varyOnCookie(c)
      const opened =
        isKeepable(c.res.status) && isSignedOut(c) && unlockedReadPasswordsOf(c, app).has(password)
      if (opened) c.res.headers.set('Cache-Control', UNLOCKED_READ_CACHE_CONTROL)
      return
    }
    if (table === undefined && isPage(c)) varyOnCookie(c)
  }

/** Whether any of the app's tables names a `readPassword`. */
export const declaresReadPassword = (app: App): boolean =>
  (app.tables ?? []).some((table) => readPasswordOfTable(table, app.tables) !== undefined)

/**
 * Mount {@link readPasswordCacheHeaders} on every request of an app whose
 * tables declare a `readPassword`; any other app is returned as it was.
 * Mounted ahead of every route, so it sees each answer last.
 */
export const mountReadPasswordCacheHeaders = (hono: Readonly<Hono>, app: App): Readonly<Hono> =>
  declaresReadPassword(app) ? (hono as Hono).use('*', readPasswordCacheHeaders(app)) : hono
