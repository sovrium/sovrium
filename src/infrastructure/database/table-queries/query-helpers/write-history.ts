/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { organizationWrittenIn } from '@/infrastructure/database/organizations/organization-hold'
import { activityEntriesWriter, logActivity, type ActivityEntry } from './activity-log-helpers'
import type { TenantDatabase } from '../statement/tenant-relation'
import type { DatabaseError } from '@/domain/errors/database-error'
import type { PortableTx } from '@/infrastructure/database/drizzle/db'

/** Where a write records its history: one of the two does it, the other nothing. */
interface WriteHistory<T> {
  /** Runs last on the write's transaction. */
  readonly beforeCommit: (tx: Readonly<PortableTx>, result: T) => Promise<void>
  /** Runs once the write is committed and reported. */
  readonly afterCommit: (result: T) => Effect.Effect<void, DatabaseError>
}

/**
 * The history of a write: `entriesOf` what it answered.
 *
 * Filed in a customer organisation, the entries are written on the write's own
 * transaction, which holds that organisation (`openWrite`): an entry committed
 * later could be filed in one whose erasure began in between, and holding it
 * again would cost each write a statement. A failure is then the write's own.
 *
 * Filed in none, they are written once it has committed, as `log` does (one
 * statement an entry by default), and a failure is logged and dropped.
 */
export const historyOf = <T>(
  database: TenantDatabase,
  entriesOf: (result: T) => readonly ActivityEntry[],
  log: (result: T) => Effect.Effect<void, DatabaseError> = (result) =>
    Effect.forEach(entriesOf(result), (entry) => logActivity(database, entry), { discard: true })
): Effect.Effect<WriteHistory<T>> =>
  organizationWrittenIn(database.dialect) === undefined
    ? Effect.succeed({ beforeCommit: () => Promise.resolve(), afterCommit: log })
    : Effect.map(activityEntriesWriter(database.dialect), (write) => ({
        beforeCommit: (tx, result) => write(tx, entriesOf(result)),
        afterCommit: () => Effect.void,
      }))
