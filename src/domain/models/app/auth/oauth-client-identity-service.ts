/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Who vouches for an OAuth client, as every screen that names one says it:
 * the consent screen at the moment a person connects it, her connected apps
 * page, and the operator console's list of connected AI clients. One
 * computation, so the three can never describe the same client differently,
 * and one for the name it gives itself ({@link displayedClientName}).
 *
 * Never "verified": a client identified by its metadata document proves only
 * that its host serves the document, not who runs the client, and a
 * registered client named itself.
 */

import { CLIENT_NAME_MAX_CHARACTERS } from '@/domain/models/app/auth/oauth-client-metadata-validation'

/** The client fields its identity is read from, as the OAuth server stores them. */
export interface OAuthClientIdentitySource {
  /** The OAuth `client_id`: for a metadata-document client, that document's `https` address. */
  readonly clientId: string
  /** Set for a client identified by its metadata document. */
  readonly clientDiscoveryId: string | undefined
}

/**
 * The host that vouches for a client identified by a Client ID Metadata
 * Document: the host of its `client_id`, which is that document's `https`
 * address, with its port when it names one. Undefined for a registered
 * client, whatever else its row says.
 */
export const identifyingHost = (client: OAuthClientIdentitySource): string | undefined => {
  if (client.clientDiscoveryId === undefined || client.clientDiscoveryId.length === 0) {
    return undefined
  }
  const address = URL.parse(client.clientId)
  return address !== null && address.protocol === 'https:' ? address.host : undefined
}

/** The origin of a registered client's first redirect address; `undefined` when it has none that parses. */
export const firstRedirectOrigin = (redirectUris: ReadonlyArray<string>): string | undefined => {
  if (redirectUris[0] === undefined) return undefined
  const first = URL.parse(redirectUris[0])
  return first === null || first.origin === 'null' ? undefined : first.origin
}

/**
 * A connected client's identity as a list row says it: the host identifying
 * a metadata-document client, else the unverified origin of a registered
 * client's first redirect address. At most one of the two is set.
 */
export const connectedClientIdentity = (
  client: OAuthClientIdentitySource & { readonly redirectUris: ReadonlyArray<string> }
): { readonly identifiedBy?: string; readonly redirectOrigin?: string } => {
  const identifiedBy = identifyingHost(client)
  if (identifiedBy !== undefined) return { identifiedBy }
  const redirectOrigin = firstRedirectOrigin(client.redirectUris)
  return redirectOrigin === undefined ? {} : { redirectOrigin }
}

/**
 * A client's name as every screen and read shows it: `undefined` when it has
 * none, or none but blanks (the screen's own "no name" wording then applies),
 * else trimmed, and cut to its first {@link CLIENT_NAME_MAX_CHARACTERS} code
 * points followed by "…" when a row stored before the bound held a longer
 * one. The stored row is never rewritten.
 */
export const displayedClientName = (name: string | null | undefined): string | undefined => {
  const trimmed = name?.trim() ?? ''
  if (trimmed === '') return undefined
  const characters = Array.from(trimmed)
  return characters.length > CLIENT_NAME_MAX_CHARACTERS
    ? `${characters.slice(0, CLIENT_NAME_MAX_CHARACTERS).join('')}…`
    : trimmed
}
