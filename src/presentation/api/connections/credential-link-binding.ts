/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The cookie binding a credential request link's consent to the browser that
 * pressed its button.
 *
 * Pressing the button leaves a cookie in that browser (`HttpOnly`,
 * `SameSite=Lax`, `Secure` on an https origin, scoped to the connection's
 * callback path) holding a random value; the OAuth state keeps only its
 * SHA256, compared in constant time at the callback. The cookie outlives the
 * state (twice its lifetime), so a consent coming back after its state expired
 * is still recognised as a link's and answered the link's could-not-complete
 * page rather than an ordinary callback's refusal.
 */

import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import { OAUTH_STATE_TTL_MS } from '@/domain/kernel/time/timeouts'
import { resolveRequestBaseUrl } from '@/presentation/api/runtime/request-origin'
import type { OAuthStateEntry } from '@/application/ports/services/oauth-state-store'
import type { Context } from 'hono'

/** The cookie binding a link's consent to the browser that pressed its button. */
export const CREDENTIAL_LINK_COOKIE = 'sovrium_credential_link'

/** The bytes of randomness the binding cookie carries. */
const BINDING_BYTES = 32

/** How long the cookie lives: twice the OAuth state's lifetime, in seconds. */
const BINDING_MAX_AGE_SECONDS = (2 * OAUTH_STATE_TTL_MS) / 1000

const sha256 = (value: string): string => createHash('sha256').update(value).digest('hex')

/** The path of connection `name`'s callback: the only path the binding cookie is sent to. */
const callbackPathOf = (name: string): string =>
  `/api/connections/${encodeURIComponent(name)}/callback`

/** A link's state as the callback read it, before anything is redeemed. */
export interface LinkState {
  readonly state: string
  readonly entry: OAuthStateEntry
}

/**
 * Leave the binding cookie in this browser, for connection `name`'s callback:
 * answers the hash the OAuth state keeps.
 */
export const bindThisBrowser = (c: Context, name: string): string => {
  const value = randomBytes(BINDING_BYTES).toString('base64url')
  setCookie(c, CREDENTIAL_LINK_COOKIE, value, {
    httpOnly: true,
    sameSite: 'Lax',
    secure: resolveRequestBaseUrl(c).startsWith('https:'),
    path: callbackPathOf(name),
    maxAge: BINDING_MAX_AGE_SECONDS,
  })
  return sha256(value)
}

/** Whether this browser presents a binding cookie to the callback it calls. */
export const presentsLinkBinding = (c: Context): boolean =>
  (getCookie(c, CREDENTIAL_LINK_COOKIE) ?? '') !== ''

/** Whether this browser holds the binding the state was opened with, compared in constant time. */
export const holdsBinding = (c: Context, entry: OAuthStateEntry): boolean => {
  const value = getCookie(c, CREDENTIAL_LINK_COOKIE) ?? ''
  if (value === '' || entry.browserBindingHash === undefined) return false
  const presented = Buffer.from(sha256(value), 'utf8')
  const kept = Buffer.from(entry.browserBindingHash, 'utf8')
  return presented.length === kept.length && timingSafeEqual(presented, kept)
}

/** The binding cookie, removed once the consent it bound has ended. */
export const unbind = (c: Context, name: string): void => {
  deleteCookie(c, CREDENTIAL_LINK_COOKIE, { path: callbackPathOf(name) })
}
