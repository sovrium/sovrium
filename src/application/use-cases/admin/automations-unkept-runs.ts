/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The runs counted rather than kept in the run history, as the admin reads
 * show them: per automation over the last 24 hours on the catalog, and among
 * the routine runs of the overview (`unkept-run-service.ts`). A read that fails
 * is logged and reads as none: the catalog and the overview still answer.
 *
 * A count says which automation ran and when, never for whom, so a key naming
 * one organisation is told of none.
 */

import { Effect } from 'effect'
import { AutomationUnkeptRunRepository } from '@/application/ports/repositories/automations/automation-unkept-run-repository'
import { wholeAppIsWithheld } from '@/application/use-cases/admin/whole-app-read'
import {
  summariseUnkeptRuns,
  unkeptRunHour,
  type UnkeptRunHourTally,
  type UnkeptRunsSummary,
} from '@/domain/models/app/automations/unkept-run-service'
import { logError } from '@/infrastructure/logging/logger'
import { onDevTimeline } from '@/infrastructure/process/server-boot-instant'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'

const HOUR_MS = 60 * 60 * 1000

/** Every automation's counted hours from the hour `from` falls in, or none when they cannot be read. */
export const unkeptRunHoursSince = (
  from: Readonly<Date>
): Effect.Effect<
  readonly UnkeptRunHourTally[],
  never,
  AutomationUnkeptRunRepository | OrganizationBoundary
> =>
  Effect.gen(function* () {
    if (yield* wholeAppIsWithheld) return []
    return yield* (yield* AutomationUnkeptRunRepository).listSince(unkeptRunHour(from))
  }).pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() => logError('[admin-automations] counted runs could not be read', cause))
    ),
    // effect-swallow: the counts annotate the catalog and the overview; without them both still answer.
    Effect.orElseSucceed((): readonly UnkeptRunHourTally[] => []),
    Effect.withSpan('admin.unkept-run-hours-since')
  )

/**
 * Each automation's counted runs over the last 24 hours, by the hour: the
 * current hour and the 23 before it, on the development timeline the runs
 * are stamped on.
 */
export const unkeptRunsOfDay: Effect.Effect<
  ReadonlyMap<string, UnkeptRunsSummary>,
  never,
  AutomationUnkeptRunRepository | OrganizationBoundary
> = Effect.suspend(() =>
  unkeptRunHoursSince(new Date(onDevTimeline().getTime() - 23 * HOUR_MS))
).pipe(Effect.map(summariseUnkeptRuns), Effect.withSpan('admin.unkept-runs-of-day'))
