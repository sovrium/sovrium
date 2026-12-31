/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The run repository's members for the one slot of an automation limited to
 * one run at a time (`automation-run-sole-slot.ts`): taken under the
 * automation's lock in one transaction on a database other servers share.
 */

import { Effect } from 'effect'
import {
  AutomationRunDatabaseError,
  type AutomationRunRepository,
} from '@/application/ports/repositories/automations/automation-run-repository'
import {
  claimSoleSlotRow,
  lockSoleSlot,
  type SoleSlotClaimRow,
} from '@/infrastructure/database/automation-run-sole-slot'
import { makeDbWrap } from '@/infrastructure/database/sql/db-effect'
import { withPromiseTransaction } from '@/infrastructure/database/transaction'
import type { RunOwnerShape } from '@/application/ports/services/run-owner'
import type { MembersOverDatabaseWith } from '@/infrastructure/database/drizzle/layer'

type Members = MembersOverDatabaseWith<typeof AutomationRunRepository, RunOwnerShape>

const wrap = makeDbWrap((cause) => new AutomationRunDatabaseError({ cause }))

/** A claim's answer, each run it replaced named by the claim's automation. */
const named = (automationName: string, row: SoleSlotClaimRow) => ({
  claimed: row.claimed,
  replaced: row.replaced.map((run) => ({ ...run, automationName })),
})

/** The members of the run repository this module implements. */
export const soleSlotMembers: Pick<Members, 'sharesRunsAcrossServers' | 'claimSoleSlot'> = {
  sharesRunsAcrossServers: (_db, dialect) => !dialect.sql.singleWriter,

  // Only a database other servers share takes the lock; one server's has nobody to lock against.
  claimSoleSlot: (db, dialect, owner) => (claim) =>
    (dialect.sql.singleWriter
      ? wrap(() => claimSoleSlotRow(db, claim, owner.name))
      : withPromiseTransaction(
          db,
          async (tx) => {
            await lockSoleSlot(tx, claim.automationName)
            return claimSoleSlotRow(tx, claim, owner.name)
          },
          (cause) => new AutomationRunDatabaseError({ cause })
        )
    ).pipe(Effect.map((row) => named(claim.automationName, row))),
}
