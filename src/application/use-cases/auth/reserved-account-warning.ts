/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import { RESERVED_ACCOUNT_IDS } from '@/domain/models/app/auth/guest-session'
import { Logger } from '@/infrastructure/logging/logger'

/**
 * The start line naming a stored account that holds an id the engine reserves:
 * the id alone, never the account's address or name, and what to do about it.
 */
export const reservedAccountWarning = (id: string): string =>
  `[auth] A stored account holds the id "${id}", reserved for the server's own use: ` +
  'remove this account and create the person again, who then gets an id the server chooses.'

/**
 * Say once at start, one line per reserved id, that a stored account holds it:
 * an account written before every road let the server choose the id. One
 * lookup by id per reserved id, never a scan of the accounts. The server
 * still starts: one account an administrator can remove is no reason to lock
 * every user out.
 */
export const warnStoredReservedAccounts: Effect.Effect<void, never, AuthRepository | Logger> =
  Effect.gen(function* () {
    const repository = yield* AuthRepository
    const logger = yield* Logger
    const held = yield* Effect.forEach(RESERVED_ACCOUNT_IDS, (id) =>
      Effect.map(repository.userExists(id), (exists) => (exists ? [id] : []))
    )
    yield* Effect.forEach(held.flat(), (id) => logger.warn(reservedAccountWarning(id)), {
      discard: true,
    })
  }).pipe(
    Effect.tapCause((cause) =>
      Effect.flatMap(Logger, (logger) =>
        logger.warn(`[auth] reserved account id check skipped: ${String(cause)}`)
      )
    ),
    // effect-swallow: see the tap above. The check only ever adds start lines;
    // a database that cannot answer it must not fail a start.
    Effect.orElseSucceed(() => undefined),
    Effect.withSpan('auth.warn-stored-reserved-accounts')
  )
