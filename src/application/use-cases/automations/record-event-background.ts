/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect, Semaphore } from 'effect'
import { InProcessDepths } from '@/application/ports/services/app-self-dispatch'
import { KeyedTurns, type PlaceInLine } from '@/application/ports/services/keyed-turns'
import { sharedPauseReading } from './paused-automation-names'
import { identifyRequester } from './requester-identity'
import { startInTrackedBackground } from './tracked-background'
import {
  recordLineOf,
  triggerRecordEventAutomations,
  type TriggerRecordEventInput,
} from './trigger-record-event'

/**
 * The events, each carrying an `identify` that looks its requester's account up
 * at most ONCE per requester id across the whole list: a batch of N rows written
 * by one person reads that person's email and name once, not N times. The lookup
 * stays lazy — `Effect.cached` runs it on the first event whose automation
 * matches, and never when none does. Each event keeps its own requester (id and
 * role); only the looked-up email and name are shared.
 */
export const shareRequesterLookups = Effect.fn('automations.share-requester-lookups')(function* (
  inputs: readonly TriggerRecordEventInput[]
) {
  const firstByPerson = new Map(
    inputs.flatMap((input) =>
      input.requester === undefined
        ? []
        : [[input.requester.id, [input.requester, input.app.languages] as const] as const]
    )
  )
  const lookups = new Map(
    yield* Effect.forEach([...firstByPerson.values()], ([requester, languages]) =>
      Effect.map(
        Effect.cached(identifyRequester(requester, languages)),
        (lookup) => [requester.id, lookup] as const
      )
    )
  )
  return inputs.map((input): TriggerRecordEventInput => {
    const { requester } = input
    const lookup = requester === undefined ? undefined : lookups.get(requester.id)
    if (requester === undefined || lookup === undefined) return input
    return {
      ...input,
      identify: Effect.map(lookup, (person) => ({
        ...requester,
        email: person.email ?? '',
        name: person.name ?? '',
        ...(person.language === undefined ? {} : { language: person.language }),
      })),
    }
  })
})

/**
 * The events, sharing one reading of the operational pauses: the first event an
 * automation may match reads them, later ones reuse that reading until it is 30
 * seconds old or a run of the batch ended in a final failure (its failure path
 * may have paused its automation), and a batch no automation could match reads
 * none. A failed reading is never shared: that event runs fail-open and the
 * next one reads again. So an automatic pause written by a run the batch
 * awaited, and saw end in a final failure, stops the batch's next run. A pause
 * written anywhere else reaches a long batch within 30 seconds, or sooner at
 * the batch's next final failure, like an operator's pause or resume: a held
 * run released later, a run of the batch that parked and fails after it
 * resumes (the batch saw it end parked, not failed), a run from another
 * source, or the console.
 */
export const sharePauseReading = Effect.fn('automations.share-pause-reading')(function* (
  inputs: readonly TriggerRecordEventInput[]
) {
  const pauses = yield* sharedPauseReading
  return inputs.map((input): TriggerRecordEventInput => ({ ...input, pauses }))
})

/**
 * How many events of one write are worked on at once. The runs they start
 * are bounded again by each automation's own concurrency limit, and one
 * automation's runs of the write go one at a time (`stagesOf`): beyond the
 * number of automations a table has, more events at once only read ahead.
 */
const EVENTS_AT_ONCE = 5

/**
 * The turn of each automation's runs inside one write: one at a time, so an
 * automation a run of the write pauses (its final failure, awaited before its
 * turn ends) starts no run for a later record of the same write, and its
 * runs keep the write's record order when they start together.
 */
const stagesOf = (inputs: readonly TriggerRecordEventInput[]) =>
  Effect.map(
    Effect.forEach(inputs[0]?.app.automations ?? [], (automation) =>
      Effect.map(Semaphore.make(1), (stage) => [automation.name, stage] as const)
    ),
    (stages) => {
      const byName = new Map(stages)
      return (name: string) =>
        <A, E, R>(effect: Effect.Effect<A, E, R>) =>
          byName.get(name)?.withPermits(1)(effect) ?? effect
    }
  )

/**
 * Dispatch the events of one write, each person's account looked up at most
 * once for the whole list, the pauses read as `sharePauseReading` says. The
 * events are worked on together, up to {@link EVENTS_AT_ONCE}: runs of
 * different records overlap, one event's automations still run one after the
 * other in declaration order, and one automation's runs of this write one at a
 * time. Each event waits in its record's line first (`places`, taken in the
 * order the writes were made, see {@link startRecordEventAutomationsInBackground}).
 */
export const dispatchRecordEventsInTurn = (
  inputs: readonly TriggerRecordEventInput[],
  places: readonly (PlaceInLine | undefined)[] = []
) =>
  Effect.flatMap(shareRequesterLookups(inputs), (identified) =>
    Effect.flatMap(sharePauseReading(identified), (shared) =>
      Effect.flatMap(stagesOf(shared), (inStage) =>
        Effect.forEach(
          shared,
          (input, index) => {
            const dispatch = triggerRecordEventAutomations({ ...input, inStage })
            return places[index]?.run(dispatch) ?? dispatch
          },
          { concurrency: EVENTS_AT_ONCE, discard: true }
        )
      )
    )
  ).pipe(Effect.withSpan('automations.dispatch-record-events-in-turn'))

/**
 * Each event's place in its record's line, taken NOW, while the write that
 * made it is handled: a record's writes start their automations in the order
 * they were made, whatever order their background work reaches the line in.
 */
export const placesInRecordLines = Effect.fn('automations.places-in-record-lines')(function* (
  inputs: readonly TriggerRecordEventInput[]
) {
  const lines = inputs.map(recordLineOf)
  const taken = yield* (yield* KeyedTurns).placesInLine(
    lines.filter((line): line is string => line !== undefined)
  )
  // Back in the events' order, `undefined` for an event with no record line.
  const counted = lines.map((line, index) =>
    line === undefined ? -1 : lines.slice(0, index).filter((l) => l !== undefined).length
  )
  return counted.map((position) => (position < 0 ? undefined : taken[position]))
})

/** Leave every place still held: the background ended, however, so no later write waits on it. */
const leaveAll = (places: readonly (PlaceInLine | undefined)[]) =>
  Effect.forEach(places, (place) => place?.leave ?? Effect.void, { discard: true })

/**
 * Each event at the depth of the chain its writer stands in. A write a request
 * the app sent to its own address made is a write of the run that asked: its
 * automations start one level deeper than that run (`InProcessDepths`, read
 * here, while the request is handled, and passed in each event — never read
 * inside the background fiber). Any other write keeps its events as they are:
 * a person's write starts its runs at depth 0. No depth is ever lowered.
 */
const atWritersDepth = (inputs: readonly TriggerRecordEventInput[]) =>
  Effect.gen(function* () {
    const depths = yield* InProcessDepths
    if (depths === undefined) return inputs
    const depth = depths.recordEventDepth + 1
    return inputs.map((input) => ({ ...input, depth: Math.max(input.depth ?? 0, depth) }))
  })

/**
 * Start the record automations of these events in ONE tracked background fiber
 * and return at once: the road that wrote the rows answers once they are
 * committed, whatever the runs take. Tracking is what lets a stopping server
 * wait for the runs or close them as stopped. The fiber keeps the services of
 * the program that started it — the server's, never a request's — and each run
 * still takes its automation's concurrency slot. Each record's place in line is
 * taken here, before the fork and without a break between the two, so the
 * background always runs or leaves it.
 */
export const startRecordEventAutomationsInBackground = (
  inputs: readonly TriggerRecordEventInput[]
) =>
  Effect.flatMap(atWritersDepth(inputs), (deep) =>
    Effect.uninterruptible(
      Effect.flatMap(placesInRecordLines(deep), (places) =>
        startInTrackedBackground(
          'record-event',
          // Interruptible again inside: a stopping server may still stop it (and its places are left).
          Effect.ensuring(
            Effect.interruptible(dispatchRecordEventsInTurn(deep, places)),
            leaveAll(places)
          )
        )
      )
    )
  ).pipe(
    Effect.withSpan('automations.start-record-event-automations-in-background', {
      attributes: { events: inputs.length },
    })
  )
