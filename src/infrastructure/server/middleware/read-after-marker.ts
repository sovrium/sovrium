/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHash, createHmac, hkdfSync, timingSafeEqual } from 'node:crypto'
import { SESSION_COOKIE_NAME } from '@/domain/models/app/auth/session-cookie'

/**
 * The read-your-writes marker: `<expiry>.<signature>`, where `<expiry>` is the
 * Unix time (seconds) until which its holder reads the primary, and
 * `<signature>` the base64url HMAC-SHA256 of `read-after:<expiry>:<binding>`
 * under a key derived from the app's auth secret for this purpose alone (HKDF,
 * its own label), so a value signed for anything else never verifies here.
 *
 * `<binding>` ties the marker to the session of the request that wrote (a
 * digest of its session cookie, the one a sign-in answer sets included), so it
 * is honoured only with that session; a request that carried none gets an
 * unbound marker, honoured only without a session.
 *
 * The caller carries it (a cookie, or a header for a client that keeps none),
 * never the process, so every web process of the app that holds the same
 * secret honours it, and nothing is kept per caller in memory. A forged,
 * altered, expired or foreign marker is simply not valid: it costs its holder
 * nothing but a replica read.
 */

/** The marker's cookie on a relaxed (loopback) posture. */
export const READ_AFTER_COOKIE = 'sovrium_read_after'

/** The marker's cookie on a secure posture: `Secure`, `Path=/`, no `Domain`. */
export const SECURE_READ_AFTER_COOKIE = `__Host-${READ_AFTER_COOKIE}`

export const READ_AFTER_HEADER = 'Sovrium-Read-After'

const MARKER = /^(\d{1,12})\.([A-Za-z0-9_-]{43})$/

/** The HKDF label of the marker's key. Changing it voids every marker in flight. */
const KEY_INFO = 'sovrium-read-after-marker-v1'

/** The marker key, derived once per auth secret. */
const keyCache = new Map<string, Buffer>()

const markerKey = (secret: string): Buffer => {
  const cached = keyCache.get(secret)
  if (cached !== undefined) return cached
  const key = Buffer.from(hkdfSync('sha256', secret, '', KEY_INFO, 32))
  keyCache.clear()
  keyCache.set(secret, key)
  return key
}

/** What binds a marker to a session: a digest of its cookie value, or nothing. */
const bindingOf = (sessionToken: string | undefined): string =>
  sessionToken === undefined || sessionToken === ''
    ? ''
    : createHash('sha256').update(sessionToken).digest('base64url')

const signatureOf = (expiry: string, binding: string, secret: string): string =>
  createHmac('sha256', markerKey(secret))
    .update(`read-after:${expiry}:${binding}`)
    .digest('base64url')

/** A marker valid until `nowSeconds + windowSeconds`, bound to `sessionToken` when given. */
export const issueReadAfterMarker = (
  secret: string,
  nowSeconds: number,
  windowSeconds: number,
  sessionToken?: string
): string => {
  const expiry = String(Math.floor(nowSeconds) + windowSeconds)
  return `${expiry}.${signatureOf(expiry, bindingOf(sessionToken), secret)}`
}

/**
 * Whether `marker` was signed for this purpose under `secret`, has not expired
 * at `nowSeconds`, and belongs to the session `sessionToken` names (none: a
 * marker issued without one).
 */
export const isValidReadAfterMarker = (
  marker: string | undefined,
  secret: string,
  nowSeconds: number,
  sessionToken?: string
): boolean => {
  const parsed = marker === undefined ? null : MARKER.exec(marker.trim())
  if (parsed === null) return false
  const [, expiry = '', signature = ''] = parsed
  if (Number(expiry) <= nowSeconds) return false
  const expected = Buffer.from(signatureOf(expiry, bindingOf(sessionToken), secret))
  const supplied = Buffer.from(signature)
  return expected.length === supplied.length && timingSafeEqual(expected, supplied)
}

/** The session cookie's names, under every browser-enforced prefix. */
const SESSION_COOKIE_NAMES: ReadonlySet<string> = new Set(
  ['', '__Secure-', '__Host-'].map((prefix) => `${prefix}${SESSION_COOKIE_NAME}`)
)

/** The `name=value` pair's value when its name is the session cookie's. */
const sessionValueOf = (pair: string): string | undefined => {
  const separator = pair.indexOf('=')
  if (separator === -1) return undefined
  return SESSION_COOKIE_NAMES.has(pair.slice(0, separator).trim())
    ? pair.slice(separator + 1).trim()
    : undefined
}

/** The session cookie's value in a `Cookie` header, or `undefined`. */
export const sessionTokenOfCookieHeader = (cookieHeader: string | undefined): string | undefined =>
  (cookieHeader ?? '')
    .split(';')
    .map(sessionValueOf)
    .find((value) => value !== undefined && value !== '')

/**
 * The session an answer's `Set-Cookie` lines leave the caller with: the new
 * session's value (a sign-in), `''` when the session is cleared (a sign-out),
 * `undefined` when the answer does not touch it.
 */
export const sessionTokenOfSetCookies = (lines: readonly string[]): string | undefined =>
  lines.map((line) => sessionValueOf(line.split(';')[0] ?? '')).find((value) => value !== undefined)
