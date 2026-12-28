/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The run repository's method for a run ended by somebody else than itself, in
 * an app serving customer organisations.
 */

import type { AutomationRunDatabaseError } from './automation-run-repository'
import type { Effect } from 'effect'

export interface CutRunMethods {
  /**
   * Of the runs `runIds`, ended by a sweep or a cancel and not by themselves,
   * empty those holding something of an organisation being erased or gone, and
   * index the others by whose data their row holds, so a later erasure finds
   * them. What such a run read last went with the server that ran it: one that
   * was handed a value by another run, that went on after a wait, or that asked
   * for an approval cannot say whose data it kept, so any erasure empties it.
   */
  readonly forgetErasedReads: (
    runIds: readonly string[]
  ) => Effect.Effect<void, AutomationRunDatabaseError>
}
