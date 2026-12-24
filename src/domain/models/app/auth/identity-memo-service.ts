/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The judgements of the identity memo: which session cookie a request carries,
 * and whether what was learned about its reader still stands.
 *
 * What was learned stands only while EVERY one of these holds:
 *  - the stamp read with the session now is the one it was learned under (the
 *    database moves the stamp on every write to the tables a reader's access
 *    is judged from, whoever writes);
 *  - it is the same session of the same account;
 *  - it was learned less than {@link IDENTITY_MEMO_CEILING_MS} ago, a backstop
 *    for a writer the triggers cannot see (a load with triggers switched off);
 *  - the session has not expired and is not due for the refresh the auth
 *    library would make, which changes with time, not with a write;
 *  - the session was not opened through a single sign-on provider, whose
 *    standing is judged by the provider settings where the library reads it;
 *  - the session is not the desktop app's, which signs someone in only while
 *    the process that made it serves the desktop app: the library's read
 *    judges that on every request, so such a session is never answered here.
 */

import { DESKTOP_SIGN_IN_METHOD } from './passkeys-service'
import { ssoProviderOfSession } from './session-limits-service'

/** How long anything learned about a reader may be used, whatever else holds. */
export const IDENTITY_MEMO_CEILING_MS = 5 * 60 * 1000

/** What a memory entry was learned for. */
export interface RememberedIdentity {
  readonly stamp: number
  readonly sessionId: string
  readonly userId: string
  /** Epoch milliseconds. */
  readonly rememberedAt: number
}

/** The session and stamp read for this request. */
export interface CurrentSession {
  readonly stamp: number
  readonly sessionId: string
  readonly userId: string
  /** Epoch milliseconds. */
  readonly expiresAt: number
  readonly signInMethod: string | null
}

/** The auth library's refresh settings, in seconds. */
export interface RefreshWindow {
  readonly expiresInSeconds: number
  readonly updateAgeSeconds: number
  /**
   * `false` when the request carries the library's "don't remember me" cookie:
   * the library never refreshes such a session on a read.
   */
  readonly refreshes: boolean
}

/**
 * Whether the auth library would refresh the session now: its last refresh is
 * `updateAge` old, read as the library reads it (`expiresAt - expiresIn + updateAge`).
 */
export const sessionRefreshDue = (expiresAt: number, window: RefreshWindow, now: number): boolean =>
  window.refreshes &&
  !(expiresAt - window.expiresInSeconds * 1000 + window.updateAgeSeconds * 1000 > now)

/** Whether what was learned for `remembered` may answer the request reading `current` at `now`. */
export const rememberedIdentityStands = (
  remembered: RememberedIdentity,
  current: CurrentSession,
  window: RefreshWindow,
  now: number
): boolean =>
  remembered.stamp === current.stamp &&
  remembered.sessionId === current.sessionId &&
  remembered.userId === current.userId &&
  now - remembered.rememberedAt < IDENTITY_MEMO_CEILING_MS &&
  now - remembered.rememberedAt >= 0 &&
  current.expiresAt > now &&
  !sessionRefreshDue(current.expiresAt, window, now) &&
  ssoProviderOfSession(current) === undefined &&
  current.signInMethod !== DESKTOP_SIGN_IN_METHOD

/**
 * The moment (epoch milliseconds, exclusive) until which what was learned for
 * `remembered`, standing for `current` now, keeps standing while the stamp does
 * not move: the first of its ceiling, the session's expiry and the refresh the
 * auth library would make. Only time moves it; a write moves the stamp.
 */
export const rememberedIdentityStandsUntil = (
  remembered: Pick<RememberedIdentity, 'rememberedAt'>,
  current: Pick<CurrentSession, 'expiresAt'>,
  window: RefreshWindow
): number =>
  Math.min(
    remembered.rememberedAt + IDENTITY_MEMO_CEILING_MS,
    current.expiresAt,
    window.refreshes
      ? current.expiresAt - window.expiresInSeconds * 1000 + window.updateAgeSeconds * 1000
      : Number.POSITIVE_INFINITY
  )

/** A session cookie as the auth library reads it: the signed value, and the token it signs. */
export interface SessionCredential {
  /** The cookie's value, decoded: `<token>.<signature>`. */
  readonly credential: string
  readonly token: string
}

const decoded = (value: string): string | undefined => {
  try {
    return decodeURIComponent(value)
  } catch {
    return undefined
  }
}

/**
 * The one session cookie named `cookieName` in a `Cookie` header, read as the
 * auth library reads it (trimmed, unquoted, URL-decoded, the token before the
 * last `.`). `undefined` unless the header carries exactly ONE cookie of that
 * name, so the cookie read here is always the one the library proved.
 */
export const sessionCredentialIn = (
  cookieHeader: string | undefined,
  cookieName: string
): SessionCredential | undefined => {
  const values = (cookieHeader ?? '').split(';').flatMap((pair) => {
    const separator = pair.indexOf('=')
    if (separator === -1 || pair.slice(0, separator).trim() !== cookieName) return []
    const raw = pair.slice(separator + 1).trim()
    return [raw.startsWith('"') && raw.endsWith('"') && raw.length > 1 ? raw.slice(1, -1) : raw]
  })
  const [only] = values
  if (values.length !== 1 || only === undefined) return undefined
  const credential = decoded(only)
  const cut = credential?.lastIndexOf('.') ?? -1
  if (credential === undefined || cut < 1) return undefined
  return { credential, token: credential.slice(0, cut) }
}
