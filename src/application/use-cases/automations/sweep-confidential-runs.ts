/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { AutomationRunRepository } from '@/application/ports/repositories/automations/automation-run-repository'
import { CONFIDENTIAL_WITHHELD_NOTE } from '@/domain/models/app/automations/confidential-run-service'
import { logError } from '@/infrastructure/logging/logger'

/**
 * Withhold again every ended confidential run that still holds a value.
 *
 * A run marked confidential when it started keeps none of its values once it
 * ends (`confidential-run-service.ts`): its finalisation writes it so, and one
 * transaction withholds what an earlier segment wrote. A withhold that failed
 * (a crash between the end and the withhold, a database that refused it) would
 * leave the values at rest for good; this sweep finishes it. Run at every boot
 * and every hour after (`register-confidential-run-sweep.ts`).
 *
 * One pass withholds at most {@link CONFIDENTIAL_SWEEP_BATCH} runs, oldest
 * first, so a pass is bounded whatever the backlog: the next pass takes the
 * rest. A run whose withhold fails is logged and left for the next pass.
 */

/** The most runs one pass withholds. */
export const CONFIDENTIAL_SWEEP_BATCH = 500

/** Withhold one run's values; answers whether it was withheld. */
const withholdOne = (runId: string) =>
  Effect.gen(function* () {
    const repo = yield* AutomationRunRepository
    const withheld = yield* Effect.result(repo.withholdRunValues(runId, CONFIDENTIAL_WITHHELD_NOTE))
    if (withheld._tag === 'Success') return true
    logError('[automation] the sweep failed to withhold a confidential run', withheld.failure, {
      'sovrium.automation.run': runId,
    })
    return false
  })

/** One pass of the sweep: how many ended confidential runs it withheld. */
export const sweepConfidentialRuns = Effect.gen(function* () {
  const repo = yield* AutomationRunRepository
  const holding = yield* repo.listRunsHoldingWithheldValues({
    note: CONFIDENTIAL_WITHHELD_NOTE,
    limit: CONFIDENTIAL_SWEEP_BATCH,
  })
  const outcomes = yield* Effect.forEach(holding, withholdOne)
  return outcomes.filter(Boolean).length
}).pipe(Effect.withSpan('automations.sweep-confidential-runs'))
