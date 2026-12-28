/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { RunRecordRef } from './automation-run-repository'

/** What a run indexes: the records it read, and the runs its synchronous calls started. */
export interface RunRefsToIndex {
  readonly refs?: readonly RunRecordRef[]
  readonly refsFromRuns?: readonly string[]
  /**
   * The app serves customer organisations: when one the run read, itself or
   * through those runs, is being erased or is gone, the run is emptied as it is written.
   */
  readonly forgetsErased?: true
}

/**
 * Where an ended run's refs go before it drops them: to the run that waited for
 * it (a synchronous call's caller), which keeps what it returned. Absent, nowhere.
 */
export interface RunRefsHandOver {
  readonly handRefsTo?: string | undefined
  /** What the run read and never indexed (a run deleted before its finalisation): handed too. */
  readonly unindexed?: RunRefsToIndex | undefined
  /** The run did not succeed: it keeps its error, so it keeps its refs while its history goes. */
  readonly keepsRefs?: true | undefined
}
