/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context, Data, type Effect } from 'effect'
import type { SecretStoreConfig } from '@/domain/models/process-env/secret-store'

/**
 * The operator's secret store (Vault, AWS Secrets Manager), read by a run
 * before its first step for the variables declared `fromStore`.
 *
 * Its adapter (`infrastructure/connections/secret-store-live.ts`) sends every
 * read through the guarded egress with one deadline, a cap on the answer and
 * no redirect followed, and keeps what it read in memory for the store's
 * cache period. Nothing it reads is logged: a value leaves the adapter only
 * as the answer of `read`.
 */

/** One secret: its keys and their values, or nothing at that path. */
export type SecretRead =
  | { readonly found: true; readonly keys: Readonly<Record<string, string>> }
  | { readonly found: false }

/**
 * The store did not answer, answered an error, or its answer could not be
 * read. `reason` names what happened in words safe for a run's error: a
 * status, a timeout; never a credential and never a value.
 */
export class SecretStoreError extends Data.TaggedError('SecretStoreError')<{
  readonly reason: string
}> {}

export class SecretStore extends Context.Service<
  SecretStore,
  {
    /** The secret at `path` in `store`, from the cache while it is fresh. */
    readonly read: (
      store: SecretStoreConfig,
      path: string
    ) => Effect.Effect<SecretRead, SecretStoreError>
  }
>()('sovrium/SecretStore') {}
