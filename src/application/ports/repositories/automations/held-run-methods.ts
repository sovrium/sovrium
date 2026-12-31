/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The run repository's methods for the runs flood protection holds
 * (`concurrency.floodProtection`): the count of a window, the held runs, their
 * claim and discard by compare-and-set, and the retention sweep's page.
 */

import type { AutomationRunDatabaseError } from './automation-run-repository'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { RunWord } from '@/domain/models/app/automations/run-withheld-values-service'
import type { Effect } from 'effect'

/** A run held by flood protection, as the release and the discard read it. */
export interface HeldRunRow {
  readonly id: string
  readonly automationId: string
  readonly triggerName: string | null
  readonly triggerData: unknown
  /** The run the message that led to it started (`message-run.ts`): its release goes on under it. */
  readonly messageRunId?: string | null
  /** What it said of its passwords as it was held: its release goes on from there. */
  readonly word: RunWord
  readonly createdAt: Date
}

/** How many runs of an automation were created since an instant, and how many of them are held. */
export interface StartsSince {
  readonly started: number
  readonly held: number
}

/** The held-run members of `AutomationRunRepository`. */
export interface HeldRunMethods {
  /**
   * Flood protection's count: one read of (`automation_id`, `created_at`),
   * over the runs of the organisation the start works in; those working in
   * none are counted together.
   */
  readonly countStartsSince: (input: {
    readonly automationId: string
    readonly since: Date
  }) => Effect.Effect<StartsSince, AutomationRunDatabaseError, OrganizationBoundary>
  /**
   * A page of an automation's held runs, oldest first, past the cursor
   * `after`, at most `limit`; with `runId`, that one only; with
   * `ofOneBurst`, those counted together with a start of the current reach.
   */
  readonly listHeldRuns: (input: {
    readonly automationId: string
    readonly runId?: string
    readonly ofOneBurst?: true
    readonly after?: { readonly createdAt: Date; readonly id: string }
    readonly limit: number
  }) => Effect.Effect<readonly HeldRunRow[], AutomationRunDatabaseError, OrganizationBoundary>
  /** Claim a held run for its release, `held` → `running`, by compare-and-set: whether it was. */
  readonly claimHeldRun: (id: string) => Effect.Effect<boolean, AutomationRunDatabaseError>
  /**
   * Discard a held run, `held` → `cancelled` by compare-and-set, with `error`,
   * its trigger data cleared and its end stamped, and close (`cancelled`) the
   * pending approval request a burst raised on it: whether it was.
   */
  readonly discardHeldRun: (input: {
    readonly id: string
    readonly error: string
  }) => Effect.Effect<boolean, AutomationRunDatabaseError>
  /** Held runs created before `before`, oldest first, past the cursor `after`, at most `limit`. */
  readonly listHeldBefore: (input: {
    readonly before: Date
    readonly after?: { readonly createdAt: Date; readonly id: string }
    readonly limit: number
  }) => Effect.Effect<readonly HeldRunRow[], AutomationRunDatabaseError>
}
