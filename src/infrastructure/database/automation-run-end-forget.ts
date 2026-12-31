/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The end of a run whose record writes stay (a success, `completed-with-errors`,
 * a `status: error` stop, a rejected approval, a cancel) deletes the run's write
 * journal in the transaction that writes it. Either both land or neither does,
 * so a failed run whose journal is still there owes its undo, and the
 * sweep that pays it (`settleOwedUndos`) never undoes writes meant to stay. When
 * neither lands, the run is still under way and is closed later as interrupted.
 *
 * The journal's deletion is one statement inside the end's transaction, not a
 * write of its own. An end fenced by its owner adds the owner to
 * its update rather than reading the run first: a run closed or taken over
 * elsewhere moves no row, so neither its status nor its journal changes, and
 * the road that took it settles both.
 */

import { eq } from 'drizzle-orm'
import { AutomationRunDatabaseError } from '@/application/ports/repositories/automations/automation-run-repository'
import { resolveDialectSchema } from '@/infrastructure/database/drizzle/dialect-schema'
import { automationRuns as runsPg } from '@/infrastructure/database/drizzle/schema/automation'
import { automationRunWrites as runWritesPg } from '@/infrastructure/database/drizzle/schema/automation-run-writes'
import { automationRuns as runsSqlite } from '@/infrastructure/database/drizzle/schema-sqlite/automation'
import { automationRunWrites as runWritesSqlite } from '@/infrastructure/database/drizzle/schema-sqlite/automation-run-writes'
import { withPromiseTransaction } from '@/infrastructure/database/transaction'
import type { RunEndForget } from '@/application/ports/repositories/automations/run-write-journal-methods'
import type { PortableDb, PortableTx } from '@/infrastructure/database/drizzle/db'
import type { Effect } from 'effect'

const runs = resolveDialectSchema(runsPg, runsSqlite)
const writes = resolveDialectSchema(runWritesPg, runWritesSqlite)

/** What an end forgetting the journal adds to its update: the run is still `owner`'s, when named. */
export const stillOwnedBy = (forget: RunEndForget | undefined) =>
  forget?.owner === undefined ? [] : [eq(runs.ownerServer, forget.owner)]

/**
 * Write run `runId`'s end through `end`, inside one transaction, and delete its
 * write journal in that transaction when the end moved the run's row (`moved`).
 * A failure of either rolls both back.
 */
export const endForgettingWrites = <A>(
  db: Readonly<PortableDb>,
  runId: string,
  end: (tx: PortableTx) => Promise<A>,
  moved: (ended: A) => boolean
): Effect.Effect<A, AutomationRunDatabaseError> =>
  withPromiseTransaction(
    db,
    async (tx) => {
      const ended = await end(tx)
      if (moved(ended)) await tx.delete(writes).where(eq(writes.runId, runId))
      return ended
    },
    (cause) => new AutomationRunDatabaseError({ cause })
  )
