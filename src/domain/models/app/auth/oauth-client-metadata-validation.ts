/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The bounds on what an OAuth client says about itself, held wherever it
 * enters: a registration request (RFC 7591) and the metadata document a
 * client is identified by. Both are written by the client, nothing else bounds
 * them, and the consent screen shows the name to a person deciding whether to
 * let the client in.
 *
 * Above a bound the client is refused, never cut: cutting would show a name
 * the client did not choose, and the honest answer to a disguised name is not
 * to let the client in.
 *
 * Every length is counted in Unicode code points, so a name of astral
 * characters (emoji, historic scripts) gets the same 100 characters as one of
 * Latin letters, whatever its UTF-16 length.
 */

/** The longest client name kept, after trimming. */
export const CLIENT_NAME_MAX_CHARACTERS = 100

/** The most redirect URIs one client may list. */
export const REDIRECT_URIS_MAX = 10

/** The longest address kept: a redirect URI, or a client, logo, policy or terms URI. */
export const CLIENT_ADDRESS_MAX_CHARACTERS = 2048

/** The longest host a redirect URI may name (the DNS limit). */
export const REDIRECT_HOST_MAX_CHARACTERS = 253

/** The address fields a client may send besides its redirect URIs, shown nowhere today. */
const ADDRESS_FIELDS = ['client_uri', 'logo_uri', 'policy_uri', 'tos_uri'] as const

/** A field of the client's metadata that broke its bound. */
export type ClientMetadataField = 'client_name' | 'redirect_uris' | (typeof ADDRESS_FIELDS)[number]

/** How many code points `text` holds. */
export const codePointCount = (text: string): number => Array.from(text).length

/**
 * Whether a code point disguises what a name says: a C0 or C1 control (line
 * breaks and tabs included), or a text-direction override or isolate
 * (U+202A to U+202E, U+2066 to U+2069).
 */
const isDisguising = (codePoint: number): boolean =>
  codePoint <= 0x1f ||
  (codePoint >= 0x7f && codePoint <= 0x9f) ||
  (codePoint >= 0x20_2a && codePoint <= 0x20_2e) ||
  (codePoint >= 0x20_66 && codePoint <= 0x20_69)

/**
 * Whether a client name keeps its bound. A name that is empty after trimming
 * counts as no name and is kept. Any other is at most
 * {@link CLIENT_NAME_MAX_CHARACTERS} code points after trimming and holds no
 * disguising character anywhere.
 */
export const isClientNameWithinBounds = (name: string): boolean => {
  const trimmed = name.trim()
  if (trimmed === '') return true
  if (codePointCount(trimmed) > CLIENT_NAME_MAX_CHARACTERS) return false
  return !Array.from(name).some((character) => isDisguising(character.codePointAt(0) ?? 0))
}

/** The host a URI names, or `undefined` when it does not parse (the library refuses it then). */
const hostOf = (uri: string): string | undefined => URL.parse(uri)?.hostname

const isAddressWithinBounds = (uri: string): boolean =>
  codePointCount(uri) <= CLIENT_ADDRESS_MAX_CHARACTERS

const isRedirectUriWithinBounds = (uri: unknown): boolean =>
  typeof uri !== 'string' ||
  (isAddressWithinBounds(uri) && codePointCount(hostOf(uri) ?? '') <= REDIRECT_HOST_MAX_CHARACTERS)

const areRedirectUrisWithinBounds = (uris: unknown): boolean =>
  !Array.isArray(uris) ||
  (uris.length <= REDIRECT_URIS_MAX && uris.every(isRedirectUriWithinBounds))

/**
 * The first field of a client's metadata that breaks its bound, or
 * `undefined` when all keep theirs. A field of another type than the
 * standard's is left to the library, which refuses it in its own words.
 */
export const clientMetadataBreach = (
  metadata: Readonly<Record<string, unknown>>
): ClientMetadataField | undefined => {
  const name = metadata['client_name']
  if (typeof name === 'string' && !isClientNameWithinBounds(name)) return 'client_name'
  if (!areRedirectUrisWithinBounds(metadata['redirect_uris'])) return 'redirect_uris'
  return ADDRESS_FIELDS.find((field) => {
    const value = metadata[field]
    return typeof value === 'string' && !isAddressWithinBounds(value)
  })
}

/** Why a field was refused, in words that repeat nothing the client sent. */
export const CLIENT_METADATA_BOUND_WORDS: Readonly<Record<ClientMetadataField, string>> = {
  client_name: `client_name must be at most ${String(CLIENT_NAME_MAX_CHARACTERS)} characters, with no control or text-direction characters`,
  redirect_uris: `redirect_uris must list at most ${String(REDIRECT_URIS_MAX)} addresses of at most ${String(CLIENT_ADDRESS_MAX_CHARACTERS)} characters, each with a host of at most ${String(REDIRECT_HOST_MAX_CHARACTERS)}`,
  client_uri: `client_uri must be at most ${String(CLIENT_ADDRESS_MAX_CHARACTERS)} characters`,
  logo_uri: `logo_uri must be at most ${String(CLIENT_ADDRESS_MAX_CHARACTERS)} characters`,
  policy_uri: `policy_uri must be at most ${String(CLIENT_ADDRESS_MAX_CHARACTERS)} characters`,
  tos_uri: `tos_uri must be at most ${String(CLIENT_ADDRESS_MAX_CHARACTERS)} characters`,
}
