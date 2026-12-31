/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The run repository's methods for the one slot of an automation limited to
 * one run at a time, held across every server of a shared database.
 */

import type { ClosedRun } from './automation-run-outcome-repository'
import type { AutomationRunDatabaseError } from './automation-run-repository'
import type { Effect } from 'effect'

export interface SoleSlotMethods {
  /**
   * Whether other servers may run this database's automations at the same
   * time (PostgreSQL). Then the one slot of an automation limited to one run
   * at a time is taken in the database ({@link claimSoleSlot}); on a database
   * one server runs (SQLite), the server's own count is the count.
   */
  readonly sharesRunsAcrossServers: boolean
  /**
   * Move the queued run `runId` of `automationName` to `running` here, with
   * this server as its owner and `admittedAt` as its start, only when no other
   * run of its automation runs under a live hold, whichever server holds it,
   * nor (with `respectQueued`) waits under another server's live hold since
   * before it. Judged and written under one lock per automation across
   * servers. A running run of it whose hold lapsed and whose record no
   * transaction holds frees the slot, and is closed as interrupted in the same
   * transaction: the run the claim `replaced`, still to be told and settled as
   * a sweep's close is. Answers whether the run took the slot.
   */
  readonly claimSoleSlot: (input: {
    readonly runId: string
    readonly automationName: string
    readonly admittedAt: Date
    readonly respectQueued: boolean
  }) => Effect.Effect<
    { readonly claimed: boolean; readonly replaced: readonly ClosedRun[] },
    AutomationRunDatabaseError
  >
}
