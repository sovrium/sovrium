/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context, Data } from 'effect'
import type { Effect } from 'effect'

/**
 * The records a mail-started chain wrote, kept on the run the message
 * started (`automation_runs.chain_writes`), so every run of the chain reads
 * the same set: a called run, a run a marked write fires, a resumed run.
 * Each key is `chainRecordKey(table, id)`.
 */

export class AutomationChainWritesDatabaseError extends Data.TaggedError(
  'AutomationChainWritesDatabaseError'
)<{
  readonly cause: unknown
}> {}

type Io<A> = Effect.Effect<A, AutomationChainWritesDatabaseError>

export class AutomationChainWritesRepository extends Context.Service<
  AutomationChainWritesRepository,
  {
    /**
     * Add records to the root's set in one statement, so runs of one chain
     * writing at once lose none of them. Once the set holds more than
     * `bound` keys nothing more is added.
     */
    readonly append: (input: {
      readonly rootRunId: string
      readonly keys: readonly string[]
      readonly bound: number
    }) => Io<void>
    /** The root's set, deduplicated; empty for a root that wrote nothing or is gone. */
    readonly read: (rootRunId: string) => Io<readonly string[]>
  }
>()('AutomationChainWritesRepository') {}
