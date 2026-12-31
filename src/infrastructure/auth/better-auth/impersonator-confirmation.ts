/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sql } from 'drizzle-orm'
import { Effect } from 'effect'
import { holdNamedPeople } from '@/infrastructure/database/account-hold'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import { withPromiseTransaction } from '@/infrastructure/database/transaction'
import type { DatabaseService } from '@/infrastructure/database/drizzle/layer'

/** A session as the library hands it to a hook, read for who opened it for someone else. */
interface OpenedSession {
  readonly id?: unknown
  readonly impersonatedBy?: unknown
}

/**
 * A borrowed session keeps the id of the administrator who opened it, with no
 * foreign key. The library writes the row itself, so her account is confirmed,
 * and held, right after: when it was erased meanwhile, the session goes too.
 * A session nobody borrowed costs nothing.
 */
export const endSessionOfErasedImpersonator = async (
  { client, dialect }: DatabaseService,
  session: OpenedSession | null | undefined
): Promise<void> => {
  const { id, impersonatedBy } = session ?? {}
  if (typeof id !== 'string' || typeof impersonatedBy !== 'string') return
  await Effect.runPromise(
    withPromiseTransaction(
      client,
      async (tx) => {
        if (await holdNamedPeople({ tx, dialect }, [impersonatedBy])) return
        await executeRawOn(
          dialect.kind,
          tx,
          sql`DELETE FROM ${dialect.sql.authTableRef('session')} WHERE id = ${id}`
        )
      },
      (cause) => cause
    )
  )
}

/** The session hooks, with every borrowed session confirmed once it is written. */
export const confirmingImpersonator =
  (database: DatabaseService) =>
  <Hooks extends { readonly create: object }>(hooks: Hooks) => ({
    ...hooks,
    create: {
      ...(hooks.create as Hooks['create']),
      after: (session: unknown): Promise<void> =>
        endSessionOfErasedImpersonator(database, session as OpenedSession | null | undefined),
    },
  })
