/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context, Data, type Effect } from 'effect'

/** Database error for the statements about the API keys working in a customer organisation. */
export class OrganizationApiKeyDatabaseError extends Data.TaggedError(
  'OrganizationApiKeyDatabaseError'
)<{
  readonly cause: unknown
}> {}

/** One API key working in an organisation, without its text or its hash. */
export interface OrganizationApiKeyRecord {
  readonly id: string
  readonly name: string | null
  /** Address of the person it acts as; empty for an account without one. */
  readonly holder: string
  /** The name on her account, as stored: it may be empty. */
  readonly holderName: string | null
  /** The scope as stored; the use-case reads it. */
  readonly scope: string | null
  readonly createdAt: Date
  readonly lastUsedAt: Date | null
}

/**
 * The API keys of the people of a customer organisation (`auth.organizations`)
 * that work in it: every key made in such an app works in one organisation.
 */
export class OrganizationApiKeyRepository extends Context.Service<
  OrganizationApiKeyRepository,
  {
    /**
     * The keys working in it, newest first; only those of `holderId` when it is
     * given. A person who left holds none.
     */
    readonly list: (
      organizationId: string,
      holderId?: string
    ) => Effect.Effect<readonly OrganizationApiKeyRecord[], OrganizationApiKeyDatabaseError>
    /** Delete one of them; `false` when no such key works in it. */
    readonly revoke: (
      organizationId: string,
      keyId: string
    ) => Effect.Effect<boolean, OrganizationApiKeyDatabaseError>
  }
>()('OrganizationApiKeyRepository') {}
