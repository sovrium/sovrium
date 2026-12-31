/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context, Data } from 'effect'
import type { UnkeptRunHourTally } from '@/domain/models/app/automations/unkept-run-service'
import type { Effect } from 'effect'

/** A read or a write of `system.automation_unkept_runs` failed. */
export class AutomationUnkeptRunDatabaseError extends Data.TaggedError(
  'AutomationUnkeptRunDatabaseError'
)<{
  readonly cause: unknown
}> {}

/** One run counted rather than kept (`unkept-run-service.ts`). */
export interface UnkeptRun {
  readonly automationName: string
  /** The UTC hour it ended in, `YYYY-MM-DDTHH`. */
  readonly hour: string
  readonly durationMs: number
  /** Its webhook answer was a 4xx. */
  readonly clientError: boolean
}

/**
 * Automation Unkept Run Repository Port.
 *
 * The runs counted rather than kept in the run history, per automation and per
 * hour, in `system.automation_unkept_runs`: how many, how many answered 4xx,
 * their total and their longest duration. A row names an automation and an
 * hour, never a person or a value the run read. Rows older than the run
 * history's retention go with it.
 */
export class AutomationUnkeptRunRepository extends Context.Service<
  AutomationUnkeptRunRepository,
  {
    /** Count one run into its automation's hour, in ONE statement. */
    readonly count: (run: UnkeptRun) => Effect.Effect<void, AutomationUnkeptRunDatabaseError>
    /** Every automation's hours from `hour` (a `YYYY-MM-DDTHH`, inclusive) on. */
    readonly listSince: (
      hour: string
    ) => Effect.Effect<readonly UnkeptRunHourTally[], AutomationUnkeptRunDatabaseError>
  }
>()('AutomationUnkeptRunRepository') {}
