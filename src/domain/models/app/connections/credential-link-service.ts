/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Two readings the credential request link's road makes, both pure.
 *
 * - **The page's language**: the pages the person following a link sees are
 *   in French when her browser's first preferred language is French, and in
 *   English otherwise, with or without an `Accept-Language` header.
 * - **The provider account**: the label of the account a completed consent
 *   connected, read from the token response's ID token (`email`, else
 *   `preferred_username`) for the audit trail, as plain text of at most 320
 *   characters. The ID token's signature is
 *   NOT checked: the token came straight from the provider's token endpoint
 *   over the code exchange, and the label only names the account to the
 *   admins, it grants nothing.
 */

/** The two languages a credential link's pages speak. */
export type CredentialLinkLanguage = 'en' | 'fr'

/** `fr` when the first language `Accept-Language` names is French, else `en`. */
export const credentialLinkLanguage = (
  acceptLanguage: string | undefined
): CredentialLinkLanguage => {
  const first = (acceptLanguage ?? '').split(',')[0] ?? ''
  const tag = (first.split(';')[0] ?? '').trim().toLowerCase()
  return tag === 'fr' || tag.startsWith('fr-') ? 'fr' : 'en'
}

/** The longest ID token read: a larger value is not read at all. */
const MAX_ID_TOKEN_LENGTH = 16_384

/** The claims of a JWT's payload, or `undefined` when it is not one. */
const payloadOf = (idToken: string): Readonly<Record<string, unknown>> | undefined => {
  const segment = idToken.split('.')[1]
  if (segment === undefined || segment === '') return undefined
  try {
    const parsed: unknown = JSON.parse(Buffer.from(segment, 'base64url').toString('utf8'))
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Readonly<Record<string, unknown>>)
      : undefined
  } catch {
    return undefined
  }
}

/** The longest account label kept: an email address's own limit. */
export const MAX_ACCOUNT_LABEL_LENGTH = 320

/** Whether a character is a control character (C0, DEL or C1): a label is plain text on one line. */
const isControl = (character: string): boolean => {
  const code = character.codePointAt(0) ?? 0
  return code <= 0x1f || (code >= 0x7f && code <= 0x9f)
}

/**
 * A claim that names something: a non-empty string, as plain text without
 * control characters, trimmed and cut to {@link MAX_ACCOUNT_LABEL_LENGTH}.
 */
const named = (value: unknown): string | undefined => {
  if (typeof value !== 'string') return undefined
  const text = Array.from(value)
    .filter((character) => !isControl(character))
    .join('')
    .trim()
    .slice(0, MAX_ACCOUNT_LABEL_LENGTH)
  return text === '' ? undefined : text
}

/**
 * The account an ID token names: its `email`, else its `preferred_username`,
 * else `undefined` (no ID token, an unreadable one, or one naming neither).
 */
export const idTokenAccount = (idToken: unknown): string | undefined => {
  if (typeof idToken !== 'string' || idToken.length > MAX_ID_TOKEN_LENGTH) return undefined
  const claims = payloadOf(idToken)
  if (claims === undefined) return undefined
  return named(claims['email']) ?? named(claims['preferred_username'])
}
