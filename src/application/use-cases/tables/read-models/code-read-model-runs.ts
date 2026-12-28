/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What the run history keeps of a `code` read model's runs: a failed run in
 * full once per kind of failure and hour, and per customer organisation it was
 * read for, its repeats counted in it, listed
 * under the read model's name (the reason no read model may share
 * its name with an automation); a successful run only counted, into its hour,
 * as a read-only webhook run is counted, never one row per page view.
 */

import { Clock, Effect } from 'effect'
import { AutomationUnkeptRunRepository } from '@/application/ports/repositories/automations/automation-unkept-run-repository'
import { ReadModelFailureRepository } from '@/application/ports/repositories/automations/read-model-failure-repository'
import { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import { unkeptRunHour } from '@/domain/models/app/automations/unkept-run-service'
import { logError } from '@/infrastructure/logging/logger'
import type { ReadModelFailureKind } from '@/application/use-cases/automations/action-handlers/read-only-bridge'

/**
 * One failed run of the read model `name`: kept in full with its one code
 * step the first time its kind fails in the hour, and only counted into that
 * kept run's `occurrences` after, so a reader at her read budget cannot grow
 * the history without bound.
 */
export const keepFailedReadModelRun = (input: {
  readonly name: string
  readonly error: string
  readonly kind: ReadModelFailureKind
  readonly durationMs: number
  /** The signed-in reader whose read failed; absent for a visitor. */
  readonly readerId?: string | undefined
}) =>
  Effect.gen(function* () {
    const completedAt = new Date(yield* Clock.currentTimeMillis)
    const reach = yield* OrganizationBoundary
    yield* (yield* ReadModelFailureRepository).keep({
      name: input.name,
      failureKey: `${input.kind}|${unkeptRunHour(completedAt)}`,
      startedAt: new Date(completedAt.getTime() - input.durationMs),
      completedAt,
      durationMs: input.durationMs,
      error: `read model '${input.name}': ${input.error}`,
      ...(input.readerId === undefined ? {} : { readerId: input.readerId }),
      ...(reach.kind === 'one' ? { organizationId: reach.organizationId } : {}),
    })
  }).pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() =>
        logError(`[read-model] a failed run of '${input.name}' could not be kept`, cause)
      )
    ),
    // effect-swallow: the reader is answered the failure either way; a lost history row is logged above.
    Effect.ignoreCause,
    Effect.withSpan('tables.keep-failed-read-model-run', {
      attributes: { 'read-model.name': input.name },
    })
  )

/**
 * One successful run of the read model `name`, or one refused before it ran
 * (`refused`: counted with the failed answers of its hour): counted into its
 * hour, never kept.
 */
export const countReadModelRun = (input: {
  readonly name: string
  readonly durationMs: number
  readonly refused?: true
}) =>
  Effect.gen(function* () {
    const at = new Date(yield* Clock.currentTimeMillis)
    yield* (yield* AutomationUnkeptRunRepository).count({
      automationName: input.name,
      hour: unkeptRunHour(at),
      durationMs: input.durationMs,
      clientError: input.refused === true,
    })
  }).pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() =>
        logError(`[read-model] a run of '${input.name}' could not be counted`, cause)
      )
    ),
    // effect-swallow: the reader is answered either way; a lost count is logged above.
    Effect.ignoreCause,
    Effect.withSpan('tables.count-read-model-run', {
      attributes: { 'read-model.name': input.name },
    })
  )
