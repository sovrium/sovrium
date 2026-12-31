/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The session tokens an answer issued, read off its `Set-Cookie` headers, in
 * every spelling a run history could keep them under.
 *
 * An answer of the app's own origin to a request an automation made signs the
 * automation in: the cookie it sets is a live credential of this app, and the
 * same token travels in a sign-in answer's body. A run's history masks each
 * spelling by value: the cookie value as set, its URL-decoded form, and the
 * token before its signature (a signed cookie is `<token>.<signature>`).
 */

/** Shorter than this, a cookie value is a flag (`true`, `1`), never a credential. */
const MIN_TOKEN_LENGTH = 8

/** The value one `Set-Cookie` header sets, or `undefined` when it sets none. */
const cookieValueOf = (header: string): string | undefined => {
  const pair = header.split(';', 1)[0] ?? ''
  const equals = pair.indexOf('=')
  if (equals < 1) return undefined
  const value = pair.slice(equals + 1).trim()
  const unquoted = value.startsWith('"') && value.endsWith('"') ? value.slice(1, -1) : value
  return unquoted === '' ? undefined : unquoted
}

const decoded = (value: string): string => {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

/** The spellings of one cookie value: as set, decoded, and the part before its signature. */
const spellingsOf = (value: string): readonly string[] => {
  const plain = decoded(value)
  const dot = plain.indexOf('.')
  const unsigned = dot > 0 ? plain.slice(0, dot) : plain
  return [value, plain, unsigned]
}

/**
 * Every token the `Set-Cookie` headers of one answer issued, in each spelling,
 * once: what a run's history must not keep of an answer of the app's own origin.
 */
export const issuedCookieTokens = (setCookies: readonly string[]): readonly string[] => [
  ...new Set(
    setCookies
      .map(cookieValueOf)
      .filter((value): value is string => value !== undefined)
      .flatMap(spellingsOf)
      .filter((spelling) => spelling.length >= MIN_TOKEN_LENGTH)
  ),
]
