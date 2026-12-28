/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { OwnedOrganization } from '@/application/ports/repositories/auth/organization-member-repository'

/**
 * Why an account cannot be removed, for every door that removes one: at once,
 * on its date, or by the erasure itself while it holds the rows it counts.
 * `message` is the sentence a person is answered with.
 */
export type AccountRemovalRefusal =
  /** She is the last account that can administer the app. */
  | { readonly reason: 'last-admin'; readonly message: string }
  /** She is the only owner of open organisations, each of them listed, by name. */
  | {
      readonly reason: 'last-owner'
      readonly message: string
      readonly organizations: readonly OwnedOrganization[]
    }
