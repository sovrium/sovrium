/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The data that started a run, across the life of its row: what the row keeps
 * whole, and what every reader of it is shown masked.
 *
 * While the run can still go on (queued, held, waiting on an approval, a
 * confirmation or a delay), its row keeps that data as the run received it, and
 * beside it, in a column no read serves, the values that must be masked in it:
 * those an in-process start handed the run (`WriteOnlyInheritance.handed`) and
 * the passwords accounts were opened with. Every door that shows the data masks
 * them as it reads ({@link withHandedValuesMasked}).
 *
 * Once the run ends, the data is stored with the handed values masked, and the
 * places they stood at take the list's place ({@link endHandOff}). A run that
 * completed loses its passwords the same way. One that failed keeps them: a
 * replay starts from what it was sent. A step that would read a value the row
 * no longer holds does not run (`unkept-values.ts`).
 */

import { Effect } from 'effect'
import { AutomationRunRepository } from '@/application/ports/repositories/automations/automation-run-repository'
import {
  replacedBetween,
  replacedInStored,
  withoutUnkeptMarks,
  withReplacedValues,
} from '@/domain/models/app/automations/replaced-values-service'
import {
  storedWithheldOf,
  wordOf,
  type RunWithheldValues,
  type RunWord,
} from '@/domain/models/app/automations/run-withheld-values-service'
import { logError } from '@/infrastructure/logging/logger'
import { heldPasswords, maskPasswords } from './account-passwords'
import { maskValues, type WriteOnlyInheritance } from './write-only-values'
import type { TriggerData } from '../resolve-trigger-data'
import type { PersistedRun } from '@/application/ports/repositories/automations/automation-run-repository'

/** `value`, a run's trigger data or a copy of it, with what its row withholds masked. */
export const withHandedValuesMasked = (run: RunWithheldValues, value: unknown): unknown =>
  maskPasswords(maskValues(value, run.handedValues ?? []), heldPasswords(run.sentPasswords ?? []))

/** What a resumed segment inherits of its row: the list it was handed, when there is one. */
export const handedInheritanceOf = (
  run: RunWithheldValues
): { readonly handed?: readonly string[] } =>
  (run.handedValues ?? []).length === 0 ? {} : { handed: run.handedValues ?? [] }

/**
 * The trigger data of a row as a run that goes on from it reads it: at each
 * place whose value the row no longer holds, a mark that stops the step reading it.
 */
export const heldTriggerDataOf = (
  run: RunWithheldValues & { readonly triggerData: unknown }
): TriggerData => {
  const { triggerData } = run
  if (triggerData === null || typeof triggerData !== 'object') return {}
  const places = replacedInStored(triggerData, run.unkeptPlaces ?? [])
  return withReplacedValues(triggerData, places) as TriggerData
}

/**
 * What the row of a run starting or pausing withholds of `triggerData`, the
 * data it runs on: the values it was handed, the passwords of its chain that
 * stand in it, the places whose value was not kept, and what the run says of its
 * passwords (`run-word.ts`).
 */
export const withheldOf = (
  triggerData: unknown,
  writeOnly: Partial<Pick<WriteOnlyInheritance, 'called' | 'handed'>> | undefined,
  passwords: readonly string[] = [],
  word: RunWord = {}
): { readonly withheld?: RunWithheldValues } => {
  const standing = [...new Set([...passwords, ...(writeOnly?.called?.passwords() ?? [])])].filter(
    (password) =>
      replacedBetween(triggerData, maskPasswords(triggerData, heldPasswords([password]))).size > 0
  )
  const withheld: RunWithheldValues = {
    handedValues: writeOnly?.handed ?? [],
    sentPasswords: standing,
    unkeptPlaces: [...replacedBetween(triggerData, withoutUnkeptMarks(triggerData)).keys()],
    ...word,
  }
  return storedWithheldOf(withheld) === undefined ? {} : { withheld }
}

/** The end states whose run nothing replays: its data keeps no password. */
const NEVER_REPLAYED: ReadonlySet<string> = new Set(['completed', 'skipped'])

/** The data an ended run keeps, and what its row still withholds of it. */
const sealed = (run: PersistedRun) => {
  const sent = run.sentPasswords ?? []
  const keepsPasswords = !NEVER_REPLAYED.has(run.status)
  const handed = (run.handedValues ?? []).filter(
    (value) => !keepsPasswords || !sent.includes(value)
  )
  const masked = maskValues(run.triggerData, handed)
  const triggerData = keepsPasswords ? masked : maskPasswords(masked, heldPasswords(sent))
  const places = replacedBetween(run.triggerData, triggerData).keys()
  return {
    triggerData,
    keeps: {
      sentPasswords: keepsPasswords ? sent : [],
      unkeptPlaces: [...new Set([...(run.unkeptPlaces ?? []), ...places])],
      ...wordOf(run),
    },
  }
}

/**
 * End the hand-off of a run that ended: store its trigger data with the values
 * it no longer needs masked, and their places in place of their list. Nothing
 * for a run whose row withholds none. A failed write is logged and left: the
 * run's outcome stands, and every read still masks the listed values.
 */
export const endHandOff = (
  run: PersistedRun | undefined
): Effect.Effect<void, never, AutomationRunRepository> => {
  if (run === undefined) return Effect.void
  const listed = [...(run.handedValues ?? []), ...(run.sentPasswords ?? [])]
  if (listed.length === 0) return Effect.void
  const { triggerData, keeps } = sealed(run)
  return Effect.gen(function* () {
    const repo = yield* AutomationRunRepository
    const ended = yield* Effect.result(
      repo.replaceTriggerData(run.id, triggerData, { withheld: keeps })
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
