/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * How the sign-in library stores the identifiers of its one-time values
 * (`auth.verification.identifier`): hashed, so a reader of the table holds no
 * link or code it could use. A reset link, a code or a pending second step is
 * stored as the SHA-256 of its identifier, and the library hashes what it is
 * handed before every lookup.
 *
 * Kept as written:
 *
 *   - `magic-link:` rows, the sign-in link: its plugin already files the link
 *     under the SHA-256 of its token (`storeToken: 'hashed'`,
 *     `plugins/magic-link.ts`), so the row holds a digest, never the link, and
 *     keeps the form a reader of the table finds it by;
 *   - `invitation:` rows, which the engine writes and reads itself (never
 *     through the library), and whose token the operator's resend reads back;
 *   - `delete-account-` rows, the account-deletion link, read by its prefix
 *     where the deletion is held.
 *
 * Every direct read of a row the library wrote goes through
 * {@link storedVerificationIdentifier}, so it finds what the library stored.
 */

/** A prefix's storage, as the library's `verification.storeIdentifier` names it. */
type StoreIdentifierOption = 'plain' | 'hashed'

/** The prefixes stored as written; everything else is hashed. */
export const PLAIN_VERIFICATION_PREFIXES: readonly string[] = [
  'invitation:',
  'delete-account-',
  'magic-link:',
]

/** The library's `verification.storeIdentifier` option. */
export const VERIFICATION_STORE_IDENTIFIER: {
  readonly default: StoreIdentifierOption
  readonly overrides: Readonly<Record<string, StoreIdentifierOption>>
} = {
  default: 'hashed',
  overrides: Object.fromEntries(PLAIN_VERIFICATION_PREFIXES.map((prefix) => [prefix, 'plain'])),
}

/**
 * The library's `verification` options: identifiers stored as above, and no
 * sweep on read (it swept expired invitations; `auth-expired-rows-sweep.ts`
 * removes expired rows instead).
 */
export const VERIFICATION_OPTIONS = {
  disableCleanup: true,
  storeIdentifier: VERIFICATION_STORE_IDENTIFIER,
} as const

/** SHA-256 of `value`, base64url without padding: the library's identifier hash. */
const sha256Base64Url = (value: string): string =>
  new Bun.CryptoHasher('sha256').update(value).digest('base64url')

/**
 * The identifier under which the library stores `identifier`: as written for a
 * {@link PLAIN_VERIFICATION_PREFIXES} prefix, its hash otherwise.
 */
export const storedVerificationIdentifier = (identifier: string): string =>
  PLAIN_VERIFICATION_PREFIXES.some((prefix) => identifier.startsWith(prefix))
    ? identifier
    : sha256Base64Url(identifier)

/**
 * Both forms a row of `identifier` may be found under: as stored now, and as
 * written before identifiers were hashed. For a reader that must reach every
 * row of a person, those an earlier version left included (an erasure).
 */
export const everyStoredFormOf = (identifier: string): readonly string[] => {
  const stored = storedVerificationIdentifier(identifier)
  return stored === identifier ? [identifier] : [identifier, stored]
}
