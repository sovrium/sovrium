/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A run started with an API key keeps to the key's limits: the key's id, name
 * and scope are recorded with the run's trigger data (`{{trigger.key}}`), so a
 * pause, a resume, a replay and a called run still answer to it, and every step
 * reads and writes under them (`PresentedKey`). A key limited to some records
 * starts its run as the person it acts for, whatever the automation declares:
 * only a run a person started is judged record by record.
 */

import { Effect } from 'effect'
import { PresentedKey } from '@/application/ports/services/presented-key'
import type { TriggerData } from '../resolve-trigger-data'

/** What a start with a key adds to the run: the key, and who it runs as. */
interface KeyedStart {
  readonly triggerData: TriggerData
  readonly userId?: string | undefined
  readonly startedByHand?: true
}

/**
 * `triggerData` with the API key the starting request was made with, and the
 * person the run acts as when the key names records. Unchanged without a key.
 */
export const startedWithKey = (triggerData: TriggerData): Effect.Effect<KeyedStart> =>
  Effect.map(PresentedKey, (key): KeyedStart => {
    if (key === undefined) return { triggerData }
    const { id, name, scope, userId } = key
    const keyed = { ...triggerData, key: { id, name, scope } }
    return scope.records === undefined
      ? { triggerData: keyed }
      : { triggerData: keyed, userId, startedByHand: true }
  }).pipe(Effect.withSpan('automations.started-with-key'))

/**
 * `run` answering to the key its trigger data records, and to that one alone:
 * a run no key started (a record event's, a failure handler's) answers to none,
 * though the request that caused it carried one.
 */
export const underRunKey =
  (triggerData: unknown) =>
  <A, E, R>(run: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> => {
    const key = (triggerData as TriggerData | null | undefined)?.key
    return run.pipe(
      Effect.provideService(
        PresentedKey,
        key === undefined ? undefined : { ...key, userId: undefined }
      ),
      Effect.withSpan('automations.under-run-key')
    )
  }

/** The `key` a called run is handed by the run that calls it; none when no key started that one. */
export const handedKey = (triggerData: TriggerData): Pick<TriggerData, 'key'> =>
  triggerData.key === undefined ? {} : { key: triggerData.key }
