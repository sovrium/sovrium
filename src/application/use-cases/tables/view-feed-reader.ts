/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { resolveRunAs } from '@/application/use-cases/automations/run/run-as-account'
import { logError } from '@/infrastructure/logging/logger'
import { getUserGroups } from './user-groups'
import { getUserRole } from './user-role'
import type { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { App } from '@/domain/models/app'

/** The account a view's feed reads as: who it is, her role and her groups. */
export interface FeedReaderAccount {
  readonly userId: string
  readonly role: string
  readonly groups: readonly string[]
}

/**
 * The account a feed's `readAs` names, judged fresh on every read exactly as
 * an automation's `runAs` account is (`run-as-account.ts`): active, its
 * address verified (and on an allowed domain), holding a role the app
 * declares, and not held for two-factor enrolment. `undefined` otherwise, and
 * the feed answers as one that does not exist: on an app open to sign-up,
 * whoever registers the address first must not become the account a feed
 * reads as. Her role is then judged as on her own requests, so the table's
 * read and `export` grants decide the rest. A failed read is logged and
 * answers `undefined`: a feed that cannot confirm its account stays closed.
 */
export const resolveFeedReader = (
  app: App,
  address: string
): Effect.Effect<FeedReaderAccount | undefined, never, AuthRepository | OrganizationBoundary> =>
  Effect.gen(function* () {
    const resolved = yield* resolveRunAs({ app, declared: address })
    if (resolved.kind !== 'account') return undefined
    const { userId } = resolved.account
    const role = yield* getUserRole(userId, app)
    const groups = yield* getUserGroups(userId)
    return { userId, role, groups }
  }).pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() => logError('[view-feed] the account a feed reads as was not read', cause))
    ),
    // effect-swallow: an account that cannot be confirmed closes the feed, never opens it.
    Effect.orElseSucceed(() => undefined),
    Effect.withSpan('tables.resolve-feed-reader')
  )
