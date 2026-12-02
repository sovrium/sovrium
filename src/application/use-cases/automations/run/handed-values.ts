/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The values an in-process start hands a run (`WriteOnlyInheritance.handed`),
 * across the life of its row.
 *
 * While the run can still go on (queued, held, waiting on an approval, a
 * confirmation or a delay), its row keeps the trigger data whole and the list
 * of handed values beside it, in a column no read serves: the segment that
 * resumes it is handed the list again, so its steps receive the real values.
 * Every door that shows the trigger data masks the listed values as it reads
 * ({@link withHandedValuesMasked}). Once the run ends, its trigger data is
 * stored with them masked and the list is dropped ({@link endHandOff}): an
 * ended run has nothing left to resume, so a replay of it runs on `***`.
 */

import { Effect } from 'effect'
import { AutomationRunRepository } from '@/application/ports/repositories/automations/automation-run-repository'
import { logError } from '@/infrastructure/logging/logger'
import { maskValues } from './write-only-values'
import type { PersistedRun } from '@/application/ports/repositories/automations/automation-run-repository'

/** A run row's handed values, as a reader masks them. */
type HandedHolder = { readonly handedValues?: readonly string[] | undefined }

/** `value`, a run's trigger data or a copy of it, with the values the run was handed masked. */
export const withHandedValuesMasked = (run: HandedHolder, value: unknown): unknown =>
  maskValues(value, run.handedValues ?? [])

/** JSON text as its value, or `undefined` when it does not parse. */
const parsedJson = (text: string): unknown => {
  try {
    return JSON.parse(text) as unknown
  } catch {
    return undefined
  }
}

/**
 * The handed values a raw run row's column holds: a list the driver decoded,
 * or the JSON text SQLite keeps when a row is read as it is stored.
 */
export const handedListOf = (stored: unknown): readonly string[] => {
  const list = typeof stored === 'string' ? parsedJson(stored) : stored
  return Array.isArray(list)
    ? list.filter((value): value is string => typeof value === 'string')
    : []
}

/** What a resumed segment inherits of its row: the list it was handed, when there is one. */
export const handedInheritanceOf = (run: HandedHolder): { readonly handed?: readonly string[] } =>
  (run.handedValues ?? []).length === 0 ? {} : { handed: run.handedValues ?? [] }

/**
 * End the hand-off of a run that ended: store its trigger data with the values
 * it was handed masked, and drop their list. Nothing for a run handed none.
 * A failed write is logged and left: the run's outcome stands, and every read
 * still masks the listed values.
 */
export const endHandOff = (
  run: PersistedRun | undefined
): Effect.Effect<void, never, AutomationRunRepository> => {
  if (run === undefined || (run.handedValues ?? []).length === 0) return Effect.void
  const masked = run.triggerData === null ? null : withHandedValuesMasked(run, run.triggerData)
  return Effect.gen(function* () {
    const repo = yield* AutomationRunRepository
    const ended = yield* Effect.result(
      repo.replaceTriggerData(run.id, masked, { endHandOff: true })
    )
    if (ended._tag === 'Failure') {
      logError('[automation] failed to mask the values an ended run was handed', ended.failure)
    }
  }).pipe(Effect.withSpan('automations.handed-values-sealed'))
}

/** {@link endHandOff} for a run known by id: read first, so its row says what it was handed. */
export const endHandOffOf = (runId: string): Effect.Effect<void, never, AutomationRunRepository> =>
  Effect.gen(function* () {
    const found = yield* Effect.result((yield* AutomationRunRepository).findById(runId))
    if (found._tag === 'Failure') {
      logError('[automation] failed to read an ended run to mask its handed values', found.failure)
      return
    }
    yield* endHandOff(found.success)
  }).pipe(Effect.withSpan('automations.handed-values-sealed-by-id'))
