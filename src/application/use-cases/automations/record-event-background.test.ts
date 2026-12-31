/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Duration, Effect } from 'effect'
import { TestClock } from 'effect/testing'
import {
  AutomationPauseDatabaseError,
  AutomationPauseRepository,
} from '@/application/ports/repositories/automations/automation-pause-repository'
import { CommentRepository } from '@/application/ports/repositories/comment-repository'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import {
  dispatchRecordEventsInTurn,
  sharePauseReading,
  shareRequesterLookups,
} from './record-event-background'
import { endedInFinalFailure, type TriggerRecordEventInput } from './trigger-record-event'
import type { App } from '@/domain/models/app'

const APP = { name: 'editorial-desk' } as unknown as App

const eventBy = (
  requester: { readonly id: string; readonly role: string } | undefined,
  id: number
) =>
  ({
    app: APP,
    tableName: 'posts',
    event: 'create',
    record: { id, title: `Post ${id}` },
    requester,
  }) satisfies TriggerRecordEventInput

/** A CommentRepository whose account lookup counts its calls. */
const countingAccounts = () => {
  const calls: string[] = []
  const repository = {
    getUserMetadataById: ({ userId }: { readonly userId: string }) =>
      Effect.sync(() => {
        calls.push(userId)
        return { id: userId, email: `${userId}@desk.test`, name: `Name of ${userId}` }
      }),
  } as unknown as CommentRepository['Service']
  return { calls, repository }
}

/** Run every event's `identify`, as each matching event's dispatch would. */
const identifyAll = (inputs: readonly TriggerRecordEventInput[]) =>
  Effect.flatMap(shareRequesterLookups(inputs), (shared) =>
    Effect.forEach(shared, (input) => input.identify ?? Effect.undefined)
  )

describe('shareRequesterLookups', () => {
  test('a batch of N rows by one person looks that account up exactly once', async () => {
    const { calls, repository } = countingAccounts()
    const camille = { id: 'u-camille', role: 'member' }
    const inputs = Array.from({ length: 25 }, (_, index) => eventBy(camille, index + 1))

    const identified = await Effect.runPromise(
      identifyAll(inputs).pipe(
        Effect.provideService(CommentRepository, repository),
        withinReach(NEUTRAL_REACH)
      )
    )

    expect(calls).toEqual(['u-camille'])
    expect(identified).toHaveLength(25)
    expect(identified.every((person) => person?.email === 'u-camille@desk.test')).toBe(true)
    expect(identified[24]).toEqual({
      id: 'u-camille',
      role: 'member',
      email: 'u-camille@desk.test',
      name: 'Name of u-camille',
    })
  })

  test('two people in one batch cost one lookup each; a guest costs none', async () => {
    const { calls, repository } = countingAccounts()
    const inputs = [
      eventBy({ id: 'u-a', role: 'member' }, 1),
      eventBy({ id: 'u-b', role: 'admin' }, 2),
      eventBy({ id: 'u-a', role: 'member' }, 3),
      eventBy(undefined, 4),
    ]

    const identified = await Effect.runPromise(
      identifyAll(inputs).pipe(
        Effect.provideService(CommentRepository, repository),
        withinReach(NEUTRAL_REACH)
      )
    )

    expect([...calls].toSorted()).toEqual(['u-a', 'u-b'])
    expect(identified[1]?.role).toBe('admin')
    expect(identified[3]).toBeUndefined()
  })

  test('the lookup is lazy: no event identified, no account read', async () => {
    const { calls, repository } = countingAccounts()
    const inputs = [eventBy({ id: 'u-a', role: 'member' }, 1)]

    await Effect.runPromise(
      shareRequesterLookups(inputs).pipe(
        Effect.provideService(CommentRepository, repository),
        withinReach(NEUTRAL_REACH)
      )
    )

    expect(calls).toEqual([])
  })
})

/** A workshop: nothing watches its deliveries; the ledger watches its invoices. */
const WORKSHOP = {
  name: 'workshop-ledger',
  tables: [
    { id: 1, name: 'deliveries', fields: [{ id: 1, name: 'parcel', type: 'single-line-text' }] },
    { id: 2, name: 'invoices', fields: [{ id: 1, name: 'reference', type: 'single-line-text' }] },
  ],
  automations: [
    {
      name: 'invoice-ledger',
      // The decoded shape: a single `trigger` is normalised into `triggers`.
      triggers: [{ type: 'record', table: 'invoices', events: ['create'] }],
      actions: [{ name: 'noted', type: 'flow', operator: 'stop', props: { status: 'success' } }],
    },
  ],
} as unknown as App

/** A pause repository whose name read counts its calls; the ledger is paused. */
const countingPauses = () => {
  const reads = { count: 0 }
  const repository = {
    listPausedNames: Effect.sync(() => {
      reads.count += 1
      return new Set(['invoice-ledger']) as ReadonlySet<string>
    }),
  } as unknown as AutomationPauseRepository['Service']
  return { reads, repository }
}

const hundredCreates = (tableName: string) =>
  Array.from({ length: 100 }, (_, index): TriggerRecordEventInput => ({
    app: WORKSHOP,
    tableName,
    event: 'create',
    record: { id: index + 1, reference: `INV-${index + 1}`, parcel: `P-${index + 1}` },
  }))

/**
 * Dispatch the batch. Every event here stops at the pause gate or before it,
 * so no run starts and no other service is reached: only the pause repository
 * is provided, and the requirements of a run are never met because never used.
 * The cast stays: the run's requirements are a dozen ports these events never
 * reach, so stubbing each would test the stubs. The contracts below, which need
 * runs, test `sharePauseReading` directly and need no cast.
 */
const dispatch = (inputs: readonly TriggerRecordEventInput[], repository: unknown) =>
  Effect.runPromise(
    dispatchRecordEventsInTurn(inputs).pipe(
      Effect.provideService(
        AutomationPauseRepository,
        repository as AutomationPauseRepository['Service']
      )
    ) as unknown as Effect.Effect<void>
  )

describe('dispatchRecordEventsInTurn', () => {
  test('100 events on a table no automation watches read the pauses not at all', async () => {
    const { reads, repository } = countingPauses()

    await dispatch(hundredCreates('deliveries'), repository)

    expect(reads.count).toBe(0)
  })

  test('100 events on a watched table read the pauses exactly once for the batch', async () => {
    const { reads, repository } = countingPauses()

    await dispatch(hundredCreates('invoices'), repository)

    expect(reads.count).toBe(1)
  })

  test('two batches read the pauses once each: a reading never outlives its batch', async () => {
    const { reads, repository } = countingPauses()

    await dispatch(hundredCreates('invoices'), repository)
    await dispatch(hundredCreates('invoices'), repository)

    expect(reads.count).toBe(2)
  })
})

/**
 * A pause repository over a mutable set: `failFirst` read attempts fail, and
 * every attempt, failed or not, is counted.
 */
const pauseTable = (options: { readonly failFirst?: number } = {}) => {
  const paused = new Set<string>()
  const reads = { count: 0 }
  const repository = {
    listPausedNames: Effect.suspend(() => {
      reads.count += 1
      return reads.count <= (options.failFirst ?? 0)
        ? Effect.fail(new AutomationPauseDatabaseError({ cause: 'connection reset' }))
        : Effect.succeed(new Set(paused) as ReadonlySet<string>)
    }),
  } as unknown as AutomationPauseRepository['Service']
  return { paused, reads, repository }
}

/**
 * The batch as `triggerRecordEventAutomations` walks it, for one watched
 * automation, `customs-filing`: each event reads the pauses through the shared
 * reading and skips the automation when paused; otherwise its run ends with
 * `status`, and a final failure marks the reading stale. `onRun` stands for the
 * run's own failure path, which may pause the automation before the run returns.
 */
const walkBatch = (
  events: number,
  run: (event: number) => { readonly status: 'success' | 'failure'; readonly pauses?: boolean },
  paused: Set<string>,
  between: (event: number) => Effect.Effect<void> = () => Effect.void
) =>
  Effect.gen(function* () {
    const inputs = hundredCreates('invoices').slice(0, events)
    const shared = yield* sharePauseReading(inputs)
    const started: number[] = []
    const seen: (readonly string[])[] = []
    yield* Effect.forEach(
      shared,
      (input, index) =>
        Effect.gen(function* () {
          yield* between(index + 1)
          const names = yield* input.pauses!.read
          seen.push([...names])
          if (names.has('customs-filing')) return
          started.push(index + 1)
          const outcome = run(index + 1)
          if (outcome.pauses === true) paused.add('customs-filing')
          const result = { runId: `r${index + 1}`, status: outcome.status, actions: {} }
          if (endedInFinalFailure(result)) yield* input.pauses!.stale
        }),
      { discard: true }
    )
    return { started, seen }
  })

const provided = <A>(
  program: Effect.Effect<A, never, AutomationPauseRepository>,
  repository: AutomationPauseRepository['Service']
) => program.pipe(Effect.provideService(AutomationPauseRepository, repository))

/** Every run fails; auto-pause at 3: the third failure's own path writes the pause. */
const failingWithAutoPauseAt3 = (event: number) => ({
  status: 'failure' as const,
  pauses: event === 3,
})

describe('sharePauseReading', () => {
  test('a healthy batch of 100 on a watched table reads the pauses exactly once', async () => {
    const { paused, reads, repository } = pauseTable()

    const { started } = await Effect.runPromise(
      provided(
        walkBatch(100, () => ({ status: 'success' }), paused),
        repository
      )
    )

    expect(reads.count).toBe(1)
    expect(started).toHaveLength(100)
  })

  test('sharing the reading reads nothing until an event asks', async () => {
    const { reads, repository } = pauseTable()

    await Effect.runPromise(provided(sharePauseReading(hundredCreates('invoices')), repository))

    expect(reads.count).toBe(0)
  })

  test('a final failure at event k reads again at k+1: the automatic pause stops the batch there', async () => {
    const { paused, reads, repository } = pauseTable()
    const { started, seen } = await Effect.runPromise(
      provided(walkBatch(8, failingWithAutoPauseAt3, paused), repository)
    )

    expect(started).toEqual([1, 2, 3])
    expect(seen[3]).toEqual(['customs-filing'])
    // One read to start, one after each of the three failures, none once paused.
    expect(reads.count).toBe(4)
  })

  test('only a final failure (failure, exhausted, timed-out) marks the reading stale', () => {
    expect(endedInFinalFailure({ runId: 'r', status: 'held', actions: {} })).toBe(false)
    expect(endedInFinalFailure({ runId: 'r', status: 'success', actions: {} })).toBe(false)
    expect(endedInFinalFailure({ runId: 'r', status: 'skipped', actions: {} })).toBe(false)
    expect(endedInFinalFailure({ runId: 'r', status: 'cancelled', actions: {} })).toBe(false)
    expect(endedInFinalFailure({ runId: 'r', status: 'waiting-delay', actions: {} })).toBe(false)
    expect(endedInFinalFailure({ runId: 'r', status: 'completed-with-errors', actions: {} })).toBe(
      false
    )
    expect(endedInFinalFailure(undefined)).toBe(false)
    expect(endedInFinalFailure({ runId: 'r', status: 'failure', actions: {} })).toBe(true)
    expect(endedInFinalFailure({ runId: 'r', status: 'exhausted', actions: {} })).toBe(true)
    expect(endedInFinalFailure({ runId: 'r', status: 'timed-out', actions: {} })).toBe(true)
  })

  test('a reading 31 seconds old is read again: an operator pause reaches the batch', async () => {
    const { paused, reads, repository } = pauseTable()
    // An operator pauses the automation while event 3 waits 31 s of clock.
    const wait = (event: number) =>
      event === 3
        ? Effect.sync(() => paused.add('customs-filing')).pipe(
            Effect.andThen(TestClock.adjust(Duration.seconds(31)))
          )
        : Effect.void

    const { started } = await Effect.runPromise(
      provided(
        walkBatch(6, () => ({ status: 'success' }), paused, wait),
        repository
      ).pipe(Effect.provide(TestClock.layer({ warningDelay: 0 })))
    )

    expect(reads.count).toBe(2)
    expect(started).toEqual([1, 2])
  })

  test('29 seconds of clock is not enough: the reading still stands', async () => {
    const { paused, reads, repository } = pauseTable()
    const wait = (event: number) =>
      event === 3
        ? Effect.sync(() => paused.add('customs-filing')).pipe(
            Effect.andThen(TestClock.adjust(Duration.seconds(29)))
          )
        : Effect.void

    const { started } = await Effect.runPromise(
      provided(
        walkBatch(6, () => ({ status: 'success' }), paused, wait),
        repository
      ).pipe(Effect.provide(TestClock.layer({ warningDelay: 0 })))
    )

    expect(reads.count).toBe(1)
    expect(started).toEqual([1, 2, 3, 4, 5, 6])
  })

  test('a failed reading is never shared: that event runs fail-open, the next one reads again', async () => {
    const { paused, reads, repository } = pauseTable({ failFirst: 1 })
    paused.add('customs-filing')

    const { started, seen } = await Effect.runPromise(
      provided(
        walkBatch(4, () => ({ status: 'success' }), paused),
        repository
      )
    )

    expect(seen[0]).toEqual([])
    expect(started).toEqual([1])
    // The failure was not kept: event 2 read again, and events 3 and 4 reused that read.
    expect(reads.count).toBe(2)
    expect(seen[1]).toEqual(['customs-filing'])
  })

  test('two batches never carry a reading over', async () => {
    const { paused, reads, repository } = pauseTable()

    await Effect.runPromise(
      provided(
        walkBatch(10, () => ({ status: 'success' }), paused),
        repository
      )
    )
    paused.add('customs-filing')
    const { started } = await Effect.runPromise(
      provided(
        walkBatch(10, () => ({ status: 'success' }), paused),
        repository
      )
    )

    expect(reads.count).toBe(2)
    expect(started).toEqual([])
  })
})
