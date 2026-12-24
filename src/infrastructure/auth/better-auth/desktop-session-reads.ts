/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A desktop session, as the auth library's read of a stored session sees it.
 *
 * - **Signs someone in only where it was made.** A desktop session row this
 *   process did not make, or read while no server of this process serves the
 *   desktop app, is handed back expired: the library answers as for no
 *   session (`desktop-session-ledger.ts`).
 * - **Ended 12 hours after its last use.** A desktop session whose last use
 *   (`updatedAt`) is more than 12 hours ago is handed back expired, so the
 *   library answers as for no session and deletes it, whatever expiry the row
 *   carries.
 * - **Not written on every read.** The library moves a session's expiry
 *   forward on a read once it is due by its own expiry setting, which a
 *   desktop session always is. When the session got its new expiry within the
 *   last few minutes, the read leaves it as it is for this request.
 * - **What it opens for the same account stays a desktop session.** A session
 *   the library opens during a request whose own session is a desktop one,
 *   for that session's account (two-step turned on or off, a password change
 *   that ends the others) or by it (an impersonation), is marked desktop, made
 *   by this process, and ends at most 12 hours from now
 *   ({@link inheritedDesktopMark}). A session for any other account (a guest
 *   sign-in, a new account made from the pane) is an ordinary one.
 * - **Its cookie stays a browser-session cookie.** The token of a desktop
 *   session read during a request is noted for that request, so the cookie
 *   the library sets again for it carries no lifetime
 *   ({@link keepDesktopCookieForTheBrowserSession}).
 */

import { defineRequestState, hasRequestState } from '@better-auth/core/context'
import { setShouldSkipSessionRefresh } from 'better-auth/api'
import { DESKTOP_SESSION_MAX_AGE_MS } from '@/domain/models/api/config/desktop-session'
import { DESKTOP_SIGN_IN_METHOD } from '@/domain/models/app/auth/passkeys-service'
import { processDesktopSessionLedger, type DesktopSessionLedger } from './desktop-session-ledger'
import type { AuthMiddlewareCtx } from './hook-context'

const EXPIRED = new Date(0)

/** The times of a stored session the desktop rule reads. */
export interface DesktopSessionTimes {
  readonly updatedAt: Date | string | number
  readonly expiresAt: Date | string | number
}

/**
 * How close to the 12-hour cap a desktop session's expiry may already be for
 * a read to leave it as it is: a session used again within these minutes is
 * not written again.
 */
export const DESKTOP_SESSION_REFRESH_SLACK_MS = 5 * 60 * 1000

const timeOf = (value: Date | string | number): number => new Date(value).getTime()

/**
 * Whether a desktop session has ended: its last use (`updatedAt`) is more
 * than 12 hours ago. An unreadable time counts as ended.
 */
export const desktopSessionIdle = (session: DesktopSessionTimes, now: number): boolean => {
  const lastUse = timeOf(session.updatedAt)
  return Number.isNaN(lastUse) || now - lastUse > DESKTOP_SESSION_MAX_AGE_MS
}

/**
 * Whether a read of a desktop session should move its expiry forward: its
 * expiry is further than {@link DESKTOP_SESSION_REFRESH_SLACK_MS} from 12
 * hours after now.
 */
export const desktopSessionRefreshDue = (session: DesktopSessionTimes, now: number): boolean =>
  !(
    timeOf(session.expiresAt) >=
    now + DESKTOP_SESSION_MAX_AGE_MS - DESKTOP_SESSION_REFRESH_SLACK_MS
  )

/** The desktop session tokens read during the current request, each with its account. */
const desktopTokensRead = defineRequestState<ReadonlyMap<string, string>>(() => new Map())

type StoredSession = Readonly<Record<string, unknown>> & Pick<DesktopSessionTimes, 'updatedAt'>

/** The times the desktop rule reads, off a stored row (its expiry as the adapter answered it). */
const timesOf = (row: StoredSession): DesktopSessionTimes => ({
  updatedAt: row.updatedAt,
  expiresAt: row['expiresAt'] as DesktopSessionTimes['expiresAt'],
})

/** Whether a stored session row is a desktop session. */
export const isDesktopSessionRow = (row: Readonly<Record<string, unknown>>): boolean =>
  row['signInMethod'] === DESKTOP_SIGN_IN_METHOD

/**
 * A desktop session row as a read hands it on: expired once idle, when the
 * ledger does not accept it (made by another process, or read while the
 * desktop channel is not armed), otherwise noted for the request, and left unwritten by this request when it was
 * moved forward within the last minutes. `byToken` is the read of the one
 * session a request carries (the reads that list an account's sessions note
 * nothing).
 */
export const judgedDesktopRead = async <R extends StoredSession>(
  row: R,
  now: number,
  byToken: boolean,
  ledger: DesktopSessionLedger = processDesktopSessionLedger
): Promise<R> => {
  const times = timesOf(row)
  const { token, userId } = row
  if (desktopSessionIdle(times, now) || typeof token !== 'string' || !ledger.accepts(token))
    return { ...row, expiresAt: EXPIRED }
  if (!byToken || typeof userId !== 'string' || !(await hasRequestState())) return row
  const read = await desktopTokensRead.get()
  await desktopTokensRead.set(new Map([...read, [token, userId]]))
  if (!desktopSessionRefreshDue(times, now)) await setShouldSkipSessionRefresh(true)
  return row
}

/** The desktop session tokens read so far in this request; none outside a request. */
const desktopTokensReadNow = async (): Promise<ReadonlyMap<string, string>> =>
  (await hasRequestState()) ? desktopTokensRead.get() : new Map()

/**
 * Whether `session` is opened for, or by, the account of a desktop session
 * read in this request: its `userId`, or the `impersonatedBy` of an
 * impersonation, is that account.
 */
const sameAccountAsRead = (
  session: Readonly<Record<string, unknown>>,
  read: ReadonlyMap<string, string>
): boolean => {
  const accounts = new Set(read.values())
  const { userId, impersonatedBy } = session
  return (
    (typeof userId === 'string' && accounts.has(userId)) ||
    (typeof impersonatedBy === 'string' && accounts.has(impersonatedBy))
  )
}

/**
 * The `session.create.before` part for a session opened while the request's
 * own session is a desktop one this process accepts, for that session's
 * account or by it: the desktop mark, an expiry of at most 12 hours from now
 * (a shorter one, an impersonation's, stays), the token recorded in the
 * ledger and noted for this request so its cookie carries no lifetime.
 * Nothing for any other session, a session for another account included.
 */
export const inheritedDesktopMark = async (
  session: Readonly<Record<string, unknown>>,
  now: number = Date.now(),
  ledger: DesktopSessionLedger = processDesktopSessionLedger
): Promise<{ readonly signInMethod?: string; readonly expiresAt?: Date }> => {
  const { token, expiresAt, userId } = session
  if (typeof token !== 'string' || typeof userId !== 'string') return {}
  const read = await desktopTokensReadNow()
  if (read.size === 0 || read.has(token) || !sameAccountAsRead(session, read)) return {}
  ledger.record(token)
  await desktopTokensRead.set(new Map([...read, [token, userId]]))
  const cap = now + DESKTOP_SESSION_MAX_AGE_MS
  return {
    signInMethod: DESKTOP_SIGN_IN_METHOD,
    expiresAt: expiresAt instanceof Date && expiresAt.getTime() < cap ? expiresAt : new Date(cap),
  }
}

/** The session token a `Set-Cookie` line sets, when it sets `name` to a value. */
const tokenSetBy = (line: string, name: string): string | undefined => {
  const pair = line.split(';', 1)[0] ?? ''
  const separator = pair.indexOf('=')
  if (separator < 0 || pair.slice(0, separator).trim() !== name) return undefined
  const value = pair.slice(separator + 1).trim()
  if (value === '') return undefined
  try {
    return decodeURIComponent(value).split('.', 1)[0]
  } catch {
    return undefined
  }
}

/** The line without its `Max-Age` and `Expires` attributes. */
const withoutLifetime = (line: string): string =>
  line
    .split(';')
    .filter((part, index) => index === 0 || !/^\s*(max-age|expires)\s*=/i.test(part))
    .join(';')

/**
 * The `Set-Cookie` lines with the session cookie of every token in `tokens`
 * stripped of its lifetime; every other line as it was. A line that deletes
 * the cookie (an empty value) is kept as it was.
 */
export const browserSessionCookies = (
  lines: readonly string[],
  name: string,
  tokens: ReadonlySet<string>
): readonly string[] =>
  lines.map((line) => {
    const token = tokenSetBy(line, name)
    return token !== undefined && tokens.has(token) ? withoutLifetime(line) : line
  })

/**
 * The `after` hook: a session cookie the library set again for a desktop
 * session read in this request carries neither `Max-Age` nor `Expires`, so
 * it ends when the desktop app's window closes, as when the app set it.
 */
export const keepDesktopCookieForTheBrowserSession = async (
  ctx: AuthMiddlewareCtx
): Promise<void> => {
  if (!(await hasRequestState())) return
  const read = await desktopTokensRead.get()
  if (read.size === 0) return
  const headers = (ctx.context as { readonly responseHeaders?: Headers }).responseHeaders
  const lines = headers?.getSetCookie() ?? []
  if (headers === undefined || lines.length === 0) return
  const kept = browserSessionCookies(
    lines,
    ctx.context.authCookies.sessionToken.name,
    new Set(read.keys())
  )
  headers.delete('set-cookie')
  kept.forEach((line) => headers.append('set-cookie', line))
}
