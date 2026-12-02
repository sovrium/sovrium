/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { InProcessDepths } from '@/application/ports/services/app-self-dispatch'
import { identifyRequester } from './requester-identity'
import { startInTrackedBackground } from './tracked-background'
import { triggerRecordEventAutomations, type TriggerRecordEventInput } from './trigger-record-event'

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
 * Start the record automations of these events in ONE tracked background fiber,
 * one event after another, and return at once: the road that wrote the rows
 * answers once they are committed, whatever the runs take. Tracking is what
 * lets a stopping server wait for the runs or close them as stopped. The fiber
 * keeps the services of the program that started it — the server's, never a
 * request's — and each run still takes its automation's concurrency slot.
 */
export const startRecordEventAutomationsInBackground = (
  inputs: readonly TriggerRecordEventInput[]
) =>
  Effect.flatMap(atWritersDepth(inputs), (deep) =>
    startInTrackedBackground(
      Effect.flatMap(shareRequesterLookups(deep), (shared) =>
        Effect.forEach(shared, triggerRecordEventAutomations, { discard: true })
      )
    )
  ).pipe(
    Effect.withSpan('automations.start-record-event-automations-in-background', {
      attributes: { events: inputs.length },
    })
  )
