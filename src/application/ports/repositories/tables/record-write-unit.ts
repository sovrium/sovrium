/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context, type Effect } from 'effect'
import type { DatabaseError } from '@/domain/errors'

/**
 * Several record writes made as ONE: the writes of `body` run on one
 * transaction handle and are stored together or not at all.
 *
 * Inside `body`, the record, batch, ledger and lookup repositories a write
 * reaches are bound to that transaction, so a write sees the rows written
 * before it (a child row linked to its parent written a moment earlier), and
 * every write the records' orchestrations make opens a savepoint of it rather
 * than a transaction of its own. Their side effects — record automations,
 * webhook deliveries, AI-compute signals — are deferred (`AfterCommit`) and
 * started, in the order they were deferred, only once the transaction
 * committed: a `body` that fails rolls everything back and starts nothing.
 *
 * Nothing slow or external belongs in `body`: no mail, no HTTP call, no
 * webhook send. It holds a connection (PostgreSQL) or the one write slot
 * (SQLite) for as long as it runs.
 */
export class RecordWriteUnit extends Context.Service<
  RecordWriteUnit,
  {
    /**
     * Run `body` as one transaction. Fails with `body`'s own failure (nothing
     * stored), or with a `DatabaseError` when the commit itself is refused.
     *
     * `author` is whose write the unit is. Her account is confirmed and held as
     * the transaction's first statement, once for every write inside it; a unit
     * whose author's account is gone runs nothing of `body` and fails.
     * `undefined`, or the engine's own actor, is a unit no person writes.
     */
    readonly inOneTransaction: <A, E, R>(
      author: string | undefined,
      body: Effect.Effect<A, E, R>
    ) => Effect.Effect<A, E | DatabaseError, R>
  }
>()('RecordWriteUnit') {}
