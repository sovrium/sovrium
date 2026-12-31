/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The addresses that read a value packed as text inside the body, where nothing
 * ahead of the route can read it: an identity token, an OAuth token, a passkey
 * answer, or the profile fields granted in the answer to a connection request,
 * which may be JSON written as text. Their whole body is held to a small size
 * instead: an ordinary one there is a few KB.
 *
 * This is the one list of them. They are addresses of the sign-in library, so a
 * version of it that starts unpacking a token from a body somewhere else, or
 * parsing JSON inside a body's schema, is caught by this module's test, which
 * reads the installed library.
 */

/** The most bytes of a body at one of these addresses (64 KiB). */
export const PACKED_TOKEN_BODY_LIMIT_BYTES = 64 * 1024

/** Where the sign-in library is served. */
const AUTH_BASE = '/api/auth'

/** Each address, below {@link AUTH_BASE}. */
export const PACKED_TOKEN_ADDRESSES: readonly string[] = [
  '/passkey/verify-registration',
  '/passkey/verify-authentication',
  '/sign-in/social',
  '/link-social',
  '/oauth2/token',
  '/oauth2/introspect',
  '/oauth2/revoke',
  '/oauth2/userinfo',
  '/oauth2/end-session',
  '/oauth2/client/rotate-keys',
  '/oauth2/consent',
]

const PATHS: ReadonlySet<string> = new Set(
  PACKED_TOKEN_ADDRESSES.map((address) => `${AUTH_BASE}${address}`)
)

/**
 * Whether `path` names one of these addresses, in any letter case and with any
 * trailing slashes: wider than the library's own match on purpose, so a
 * spelling it might accept later is held too.
 */
export const isPackedTokenAddress = (path: string): boolean =>
  PATHS.has(path.toLowerCase().replace(/\/+$/, ''))

/** The limit there: 64 KiB, or the API's own (`apiLimitBytes`) when that is lower. */
export const packedTokenBodyLimitBytes = (apiLimitBytes: number): number =>
  Math.min(PACKED_TOKEN_BODY_LIMIT_BYTES, apiLimitBytes)
