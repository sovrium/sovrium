/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Admin run-retry entry point (Consoles-as-Config CAP-3 — the one net-new
 * backend the campaign deferred).
 *
 * The native admin dashboard's run-detail "Réessayer" gesture targets
 * `POST /api/admin/automations/runs/:runId/retry` — a runId-only path (no
 * automation name in the URL, unlike the schema-author `:name/runs/:id/replay`
 * endpoint). This use-case resolves the run by id, derives its automation name
 * from the persisted row, then delegates to the EXISTING replay engine
 * ({@link replayAutomationRun}) so the retry resumes at the step that failed,
 * with the steps before it neither run again nor forgotten, rather than
 * re-implementing run execution.
 *
 * Loading the run first (rather than letting `replayAutomationRun` fail on a
 * missing run) lets the route surface an anti-enumeration 404 (S1) for an
 * unknown runId without leaking whether an id of that shape exists.
 */

import { Effect, MutableRef } from 'effect'
import { AutomationRunRepository } from '@/application/ports/repositories/automations/automation-run-repository'
import { logError } from '@/infrastructure/logging/logger'
import {
  replayAutomationRun,
  type ReplayAutomationRunError,
  type ReplayRequirements,
} from './replay-automation-run'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { App } from '@/domain/models/app'

/** Options for {@link retryAutomationRun}. */
export interface RetryAutomationRunOptions {
  /** The persisted run to re-fire (its automation name is read from the row). */
  readonly runId: string
  /** The live app schema (carries the automation definition + env contract). */
  readonly app: App
  /** Acting admin's user id, threaded into the new run's audit context. */
  readonly userId?: string
}

/** The new run a retry started; how it ended is its own row's to say. */
export interface RetriedRun {
  readonly runId: string
}

/**
 * Retry an automation run by id. Resolves the run → its automation name →
 * the existing {@link replayAutomationRun} engine, which creates a NEW run
 * that resumes at the step that failed: the steps before it are skipped (their
 * side effects fire once) and their recorded outputs reused, the failed step
 * and every one after it run again, and the original run's row is never mutated.
 *
 * Fails with `AutomationRunNotFound` when the run id is unknown, or names a run
 * the caller does not reach (another organisation's, for a key naming one, in
 * an app serving several): it starts nothing then — the route maps that to a 404 (anti-enumeration, S1) — and with the repository's own
 * `AutomationRunDatabaseError` when the store could not be read, which the route
 * must NOT answer as a 404: nothing was learned about whether the run exists.
 */
export const retryAutomationRun = (
  options: RetryAutomationRunOptions
): Effect.Effect<RetriedRun, ReplayAutomationRunError, ReplayRequirements | OrganizationBoundary> =>
  Effect.gen(function* () {
    const { runId, app, userId } = options

    const repo = yield* AutomationRunRepository
    // No `mapError`: a read that FAILED is not a read that found nothing. Only
    // the `undefined` row below is an unknown runId, and only it earns the 404.
    const run = yield* repo.findReadable(runId)
    if (run === undefined) {
      return yield* Effect.fail({ _tag: 'AutomationRunNotFound' as const, runId })
    }

    const admitted = MutableRef.make<string | undefined>(undefined)
    return yield* replayAutomationRun({
      name: run.automationName,
      runId,
      app,
      ...(userId !== undefined ? { userId } : {}),
      onAdmitted: (id) => MutableRef.set(admitted, id),
    }).pipe(
      Effect.map((started): RetriedRun => ({ runId: started.runId })),
      // The new run stopped on an internal error too: it was started, and its own row says
      // how it ended, as for one whose step failed. One never admitted started nothing.
      Effect.catchDefect((defect) => {
        const started = MutableRef.get(admitted)
        if (started === undefined) return Effect.die(defect)
        return Effect.sync((): RetriedRun => {
          logError(`[automation] run ${started}, a retry of ${runId}, stopped inside`, defect)
          return { runId: started }
        })
      })
    )
  }).pipe(Effect.withSpan('automations.retry-automation-run'))
