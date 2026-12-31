/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { purgeAccount } from '@/infrastructure/database/account-purge'
import { resolvePurgeTableAuthorship } from '@/infrastructure/database/account-purge-authorship'
import { liveErasureSeams } from '@/infrastructure/database/account-purge-objects'
import { answerErasure } from './account-erasure-answer'
import { sessionUserId } from './hook-context'
import type { AppMetaForOrg } from './auth-database-hooks'
import type { AuthHookPolicies } from '@/application/ports/contracts/auth-hook-policies'
import type { Auth } from '@/domain/models/app/auth'
import type { DatabaseService } from '@/infrastructure/database/drizzle/layer'

/**
 * An administrator's removal of an account is the full erasure.
 *
 * `POST /admin/remove-user` (the console's Delete account, and any
 * administrator through the API) deletes the account through the auth
 * library's own user delete, whose `delete.before` database hook runs this:
 * once the endpoint has checked the caller may remove accounts and that the
 * account exists, the erasure every other door runs (`purgeAccount`) erases
 * it, at once, with no grace period. Her authored records, comments, files,
 * submissions and the rest of the erasure census go with her; the
 * `account.deletion.purged` entry names the administrator as its actor. The
 * library's own deletes that follow find nothing left.
 *
 * The last-admin rail is the erasure's own: a removal that would leave no
 * administrator able to sign in writes nothing and answers 409. Her rows in
 * the app's outside tables go before the account, and one that could not reach
 * them answers 503; one the app's own database refuses, or cannot be read for,
 * answers 500 (`answerErasure`).
 *
 * Every other road that deletes an account row (the self-service mailed link,
 * which erases before the library deletes) is not this endpoint and is left
 * to its own door.
 */

/** The administrator's removal, as the database hook context names it. */
const REMOVE_USER_PATH = '/admin/remove-user'

/** The endpoint context the auth library hands a database hook, as far as this reads it. */
type RemovalHookCtx = Readonly<{
  path?: unknown
  context?: Readonly<{ session?: unknown }>
}> | null

/** What the erasure an administrator's removal runs reads of the app. */
export interface AdminRemovalErasureInput {
  readonly authConfig: Auth | undefined
  readonly appMeta: AppMetaForOrg | undefined
  readonly database: DatabaseService
  readonly policies: Pick<AuthHookPolicies, 'eraseRowsElsewhere'>
}

/**
 * The `user.delete.before` step that erases an account an administrator
 * removes. Any other deletion is left alone. A refusal or a failure throws what
 * the endpoint answers (`answerErasure`), and leaves the account as it was.
 */
export const eraseOnAdminRemoval =
  (input: AdminRemovalErasureInput, purge: typeof purgeAccount = purgeAccount) =>
  async (user: Readonly<{ id: string }>, ctx: unknown): Promise<void> => {
    const hookCtx = ctx as RemovalHookCtx
    const name = input.appMeta?.name
    if (hookCtx?.path !== REMOVE_USER_PATH || name === undefined) return
    const tables = input.appMeta?.tables
    await answerErasure({
      userId: user.id,
      app: { auth: input.authConfig, tables },
      eraseRowsElsewhere: input.policies.eraseRowsElsewhere,
      database: input.database,
      erase: () =>
        purge(
          user.id,
          (tables ?? []).map((table) => resolvePurgeTableAuthorship(tables, table.name)),
          {
            auth: input.authConfig,
            name,
            forms: input.appMeta?.forms,
            runs: input.appMeta,
            erasedBy: sessionUserId(hookCtx.context?.session),
          },
          liveErasureSeams(input.database)
        ),
    })
  }
