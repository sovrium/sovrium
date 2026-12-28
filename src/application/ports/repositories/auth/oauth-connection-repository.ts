/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context, Data, type Effect } from 'effect'
import type { ConnectionAccess } from '@/domain/models/app/auth/oauth-connection-access-service'

/** Database error for the reads and the ending of a person's OAuth connections. */
export class OAuthConnectionError extends Data.TaggedError('OAuthConnectionError')<{
  readonly cause: unknown
}> {}

/**
 * One connection: a person's standing consent to one OAuth client, as the
 * consent screen stored it, beside the client it names.
 *
 * Neither a token nor a secret nor a scope string is on the record: a
 * connection is described, never handed out.
 */
export interface OAuthConnectionRecord {
  /** The person who gave the consent. */
  readonly userId: string
  /** The client's stored row id: the target of a disconnect, never its `client_id`. */
  readonly clientRowId: string
  /** The client's OAuth `client_id`, which grants and tokens are keyed by. */
  readonly clientId: string
  readonly name: string | undefined
  /** Set for a client identified by its metadata document. */
  readonly clientDiscoveryId: string | undefined
  readonly redirectUris: ReadonlyArray<string>
  /** When the person gave her consent. */
  readonly connectedAt: Date
  /** When the client last obtained a stored token for her; `undefined` when none is stored. */
  readonly lastActiveAt: Date | undefined
  /** What the client may do as her: read only, or read and change. */
  readonly access: ConnectionAccess
  /** Whether a token stored for it, naming no organisation, came from a session a passkey opened. */
  readonly fromPasskey?: boolean
  /** The names of the organisations it works in, in an app serving several; absent elsewhere. */
  readonly organizations?: ReadonlyArray<string>
  /** Its consents, newest first, once one of them names an organisation; absent elsewhere. */
  readonly consents?: ReadonlyArray<OAuthConnectionConsent>
}

/** One consent of a connection: the organisation it was given for, and what the client may do there. */
export interface OAuthConnectionConsent {
  /** `undefined` for a consent naming none. */
  readonly organizationId: string | undefined
  readonly access: ConnectionAccess
  /** {@link OAuthConnectionRecord.fromPasskey}, for a consent naming none. */
  readonly fromPasskey?: boolean
}

/** A connection as a token names it. */
export interface OAuthConnectionKey {
  readonly userId: string
  readonly clientId: string
  /** The organisation the connection works in; `undefined` for one that names none. */
  readonly organizationId: string | undefined
}

/** The OAuth connections an ending removed, read before they went. */
export type EndedOAuthConnections<E> = Effect.Effect<ReadonlyArray<OAuthConnectionRecord>, E>

/**
 * One OAuth client as its stored row names it: what a screen or the audit
 * trail says about a client, read without any connection to it.
 */
export type OAuthClientRecord = Pick<
  OAuthConnectionRecord,
  'clientRowId' | 'clientId' | 'name' | 'clientDiscoveryId' | 'redirectUris'
>

/**
 * The connections a person holds to OAuth clients, and their end.
 *
 * A connection is the person's consent to a client (`oauth_consent`) and the
 * grants it bought: the refresh tokens, and the access tokens stored for them.
 * The sign-in library writes all three when she allows a client; this port
 * reads them, and ends a connection by removing all three at once, because a
 * removed consent that left a refresh token alive would end nothing, and the
 * library's own consent deletion revokes no token.
 */
export class OAuthConnectionRepository extends Context.Service<
  OAuthConnectionRepository,
  {
    /**
     * Whether the person holds a consent for the client, given no later than
     * `issuedAt`, for the organisation the connection names, to which she still
     * belongs. One indexed read. A token issued before its
     * connection ended reads `false` even after the person connects the same
     * client again, because the new consent is younger than the token.
     */
    readonly connectionStands: (
      connection: OAuthConnectionKey,
      issuedAt: Readonly<Date>
    ) => Effect.Effect<boolean, OAuthConnectionError>

    /**
     * What a token of the connection issued at `issuedAt` may do: the access
     * recorded on her newest consent {@link connectionStands} would find, or
     * `undefined` when none stands (the token stands on nothing). Read on every call, so a change applies to tokens already
     * issued.
     */
    readonly connectionAccess: (
      connection: OAuthConnectionKey,
      issuedAt: Readonly<Date>
    ) => Effect.Effect<ConnectionAccess | undefined, OAuthConnectionError>

    /**
     * Record what `userId`'s connection to the client `clientId` may do, on
     * every consent she holds for it, or on the one given for `organizationId`
     * when it is named. Answers how many consents were changed;
     * no token is touched, so the client keeps its connection.
     */
    readonly setConnectionAccess: (
      userId: string,
      clientId: string,
      access: ConnectionAccess,
      organizationId?: string
    ) => Effect.Effect<number, OAuthConnectionError>

    /**
     * Change what `userId`'s connection to the client `clientId` may do, only
     * on the consents whose stored access reads otherwise (an empty value
     * reads `read`). Answers how many consents changed: none when every one
     * already read `access`, so of two identical changes at once one answers
     * the rows and the other none.
     */
    readonly changeConnectionAccess: (
      userId: string,
      clientId: string,
      access: ConnectionAccess
    ) => Effect.Effect<number, OAuthConnectionError>

    /**
     * Whether the opaque access or refresh token `token` stands on its
     * connection, read from its stored row: the person it names holds a
     * consent for its client given no later than the row was created. A token
     * with no stored row, or whose row names no person, does not stand; a
     * token of a client that skips consent stands on its row.
     */
    readonly storedTokenStands: (token: string) => Effect.Effect<boolean, OAuthConnectionError>

    /**
     * End the person's connection to the client `clientId`, or to every
     * client when it is absent: her consents removed, her refresh tokens and
     * the access tokens stored for her deleted. Answers the connections that
     * ended, read before they went: one per client whose consent the call removes,
     * none when she held none.
     */
    readonly endConnections: (
      userId: string,
      clientId?: string
    ) => Effect.Effect<ReadonlyArray<OAuthConnectionRecord>, OAuthConnectionError>

    /**
     * The client whose OAuth `client_id` is `clientId`, as its row names it;
     * `undefined` when no client has that id.
     */
    readonly findClient: (
      clientId: string
    ) => Effect.Effect<OAuthClientRecord | undefined, OAuthConnectionError>

    /**
     * The connections, newest first: the person's own when `userId` is given,
     * every person's otherwise. A consent whose client no longer exists is
     * not a connection and is left out.
     */
    readonly listConnections: (
      userId?: string
    ) => Effect.Effect<ReadonlyArray<OAuthConnectionRecord>, OAuthConnectionError>
  }
>()('OAuthConnectionRepository') {}
