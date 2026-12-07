/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context, Data, type Effect } from 'effect'

/** Database error for the standing read of an OAuth client. */
export class OAuthClientStandingError extends Data.TaggedError('OAuthClientStandingError')<{
  readonly cause: unknown
}> {}

/**
 * Whether people use an OAuth client that names itself by the https address
 * of its metadata document: what the request budget for such clients reads
 * before the sign-in library fetches anything (`metadata-client-budgets.ts`).
 *
 * Read-only: every write to the OAuth tables belongs to the sign-in library.
 */
export class OAuthClientStandingRepository extends Context.Service<
  OAuthClientStandingRepository,
  {
    /**
     * Whether `clientId` is a CONNECTED metadata-document client: stored by
     * the metadata-document plugin, and holding a consent, or an access or a
     * refresh token that is neither revoked nor expired at `now`. One
     * statement, each probe on its table's `client_id` index.
     */
    readonly isConnectedMetadataClient: (
      clientId: string,
      now: Readonly<Date>
    ) => Effect.Effect<boolean, OAuthClientStandingError>
  }
>()('OAuthClientStandingRepository') {}
