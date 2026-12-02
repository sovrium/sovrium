/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context, type Effect } from 'effect'
import type { DatabaseError } from '@/domain/errors'
import type {
  ConfigApplyClaim,
  RecordedConfigApply,
} from '@/domain/models/app/automations/trigger/config-applied-service'

/** One run an apply queues: the automation it belongs to and what it receives. */
export interface QueuedConfigAppliedRunInput {
  readonly automationId: string
  readonly triggerName: string | undefined
  readonly triggerData: unknown
  readonly confidential: boolean
}

/** A run an apply queued and no process has started yet. */
export interface QueuedConfigAppliedRun {
  readonly runId: string
  /** The configuration whose apply queued it. */
  readonly version: string
  /** When the apply queued it: the run's creation instant. */
  readonly queuedAt: Date
}

/**
 * The configurations a database recorded (`system.config_applies`) and the
 * runs their applies queued (`system.config_apply_runs`).
 *
 * A configuration is announced once per database: `recordAndQueue` inserts
 * its row only if its version is absent, and in the same transaction writes
 * one `queued` run per listening automation, each with a mark. Of several
 * processes recording the same version, one lands. A queued run is started by
 * whichever process claims it first (`claimQueuedRun`), the next boot included
 * when a stop came between the apply and the start.
 */
export class ConfigApplyRepository extends Context.Service<
  ConfigApplyRepository,
  {
    /** The configuration recorded last, or `undefined` before the first one. */
    readonly latest: Effect.Effect<RecordedConfigApply | undefined, DatabaseError>
    /**
     * Record the apply and queue its runs, in one transaction: the ids of the
     * runs queued, or `undefined` when the version was recorded before, in
     * which case nothing is written.
     */
    readonly recordAndQueue: (
      apply: ConfigApplyClaim,
      runs: readonly QueuedConfigAppliedRunInput[]
    ) => Effect.Effect<readonly string[] | undefined, DatabaseError>
    /** The runs applies queued that no process has started yet, oldest first. */
    readonly queuedRuns: Effect.Effect<readonly QueuedConfigAppliedRun[], DatabaseError>
    /**
     * Start one queued run: `queued` → `running` by compare-and-set, `true` for
     * the one caller that moved it. Its mark is cleared either way.
     */
    readonly claimQueuedRun: (runId: string, at: Date) => Effect.Effect<boolean, DatabaseError>
  }
>()('ConfigApplyRepository') {}
