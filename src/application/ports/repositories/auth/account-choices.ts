/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { AuthDatabaseError } from './auth-repository'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { Effect } from 'effect'

/** One account a `user` picker offers. */
export interface AccountChoice {
  readonly id: string
  readonly label: string
  readonly role?: string
}

/**
 * Who a person may choose among the accounts of the app, as `AuthRepository`
 * reads it. In an app serving several customer organisations she is offered the
 * people of the one she works in, staff are offered everybody, and somebody
 * working in none is offered nobody.
 */
export interface AccountChoiceReads {
  /**
   * The accounts a `user` picker offers, each labelled by its name — or, for
   * an account with none, by its email with the mailbox masked, since the
   * directory reaches every signed-in visitor — ordered by that label, at
   * most `limit` of them, in ONE query. A banned account is not offered; given
   * `roles` (a field's `candidates`), only the accounts holding one, in the
   * query. The role is read for the server alone and never reaches a page.
   */
  readonly listAccountChoices: (
    limit: number,
    roles?: readonly string[]
  ) => Effect.Effect<readonly AccountChoice[], AuthDatabaseError, OrganizationBoundary>
  /**
   * Which of `userIds` belong to the organisation the caller works in, in one
   * read: all of them where nothing limits her (an app serving no organisation,
   * staff, a job serving them all), none for a caller working in none. Neither
   * of those reads anything, and neither does an empty list.
   */
  readonly colleaguesAmong: (
    userIds: readonly string[]
  ) => Effect.Effect<ReadonlySet<string>, AuthDatabaseError, OrganizationBoundary>
}
