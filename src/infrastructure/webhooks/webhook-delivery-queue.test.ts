/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Data, Deferred, Effect, Fiber } from 'effect'
import {
  QUEUED_PER_WEBHOOK,
  makeDeliveryQueue,
  queueFullMessage,
  runAdmitted,
  type DeliveryQueue,
  type Refill,
  type WebhookKey,
} from './webhook-delivery-queue'

/** A refill read that could not reach the outbox. */
class OutboxUnreachable extends Data.TaggedError('OutboxUnreachable')<{
  readonly reason: string
}> {}

interface Row {
  readonly id: string
  readonly tableName: string
  readonly webhookName: string
}

const rows = (webhookName: string, count: number, from = 0): readonly Row[] =>
  Array.from({ length: count }, (_, index) => ({
    id: `${webhookName}-${String(from + index)}`,
    tableName: 'orders',
    webhookName,
  }))

/**
 * A receiver that never answers: each admitted series records itself as
 * claimed and waits on `gate`. Tracks the most deliveries of `webhook` ever
 * queued at once.
 */
const blockedReceiver = (queue: DeliveryQueue, gate: Deferred.Deferred<void>) => {
  const claimed: string[] = []
  const peak = { value: 0 }
  const runOne = (row: Row) =>
    Effect.gen(function* () {
      claimed.push(row.id)
      peak.value = Math.max(peak.value, queue.queuedOf(row))
      yield* Deferred.await(gate)
      return 'delivered' as const
    })
  return { claimed, peak, runOne }
}

/** Fork `runAdmitted`, let every admitted series start, and hand back the fiber. */
const forkAndSettle = <A>(effect: Effect.Effect<A>) =>
  Effect.gen(function* () {
    const fiber = yield* Effect.forkChild(effect)
    yield* Effect.yieldNow
    yield* Effect.sleep('5 millis')
    return fiber
  })

describe('runAdmitted: the per-webhook queue bound', () => {
  test('N + k deliveries against a blocked receiver: at most N queued, N claimed', async () => {
    const queue = makeDeliveryQueue(5)
    const logged: string[] = []
    await Effect.runPromise(
      Effect.gen(function* () {
        const gate = yield* Deferred.make<void>()
        const receiver = blockedReceiver(queue, gate)
        const fiber = yield* forkAndSettle(
          runAdmitted(queue, rows('fulfilment', 8), receiver.runOne, {
            bound: 5,
            log: (line) => logged.push(line),
          })
        )
        expect(receiver.claimed).toHaveLength(5)
        expect(receiver.peak.value).toBeLessThanOrEqual(5)
        expect(receiver.claimed).toEqual(rows('fulfilment', 5).map((row) => row.id))
        yield* Deferred.succeed(gate, undefined)
        yield* Fiber.join(fiber)
      })
    )
  })

  test('the deliveries past the bound are left, with one log line naming the webhook, its table and how many', async () => {
    const queue = makeDeliveryQueue(5)
    const logged: string[] = []
    const results = await Effect.runPromise(
      runAdmitted(queue, rows('fulfilment', 8), () => Effect.succeed('delivered'), {
        bound: 5,
        log: (line) => logged.push(line),
      })
    )
    expect(results.map(({ candidate }) => candidate.id)).toEqual(
      rows('fulfilment', 5).map((row) => row.id)
    )
    expect(logged).toEqual([
      '[webhooks] delivery queue full for webhook "fulfilment" on table "orders": 5 deliveries queued, 3 left in the outbox',
    ])
  })

  test.each(['delivered', 'parked', 'dead', 'defect', 'interrupted'] as const)(
    'a slot is given back when its series ends %s, and a fresh burst of N is fully admitted',
    async (ending) => {
      const queue = makeDeliveryQueue(3)
      const runOne = (): Effect.Effect<string> => {
        if (ending === 'defect') return Effect.die(new Error('engine fault'))
        if (ending === 'interrupted') return Effect.interrupt
        return Effect.succeed(ending)
      }
      await Effect.runPromiseExit(runAdmitted(queue, rows('fulfilment', 3), runOne, { bound: 3 }))
      expect(queue.queuedOf(rows('fulfilment', 1)[0]!)).toBe(0)
      const logged: string[] = []
      const again = await Effect.runPromise(
        runAdmitted(queue, rows('fulfilment', 3, 3), () => Effect.succeed('delivered'), {
          bound: 3,
          log: (line) => logged.push(line),
        })
      )
      expect(again).toHaveLength(3)
      expect(logged).toEqual([])
    }
  )

  test('a whole run interrupted while its series wait gives every slot back', async () => {
    const queue = makeDeliveryQueue(4)
    await Effect.runPromise(
      Effect.gen(function* () {
        const gate = yield* Deferred.make<void>()
        const receiver = blockedReceiver(queue, gate)
        const fiber = yield* forkAndSettle(
          runAdmitted(queue, rows('fulfilment', 4), receiver.runOne, { bound: 4 })
        )
        expect(queue.queuedOf(rows('fulfilment', 1)[0]!)).toBe(4)
        yield* Fiber.interrupt(fiber)
      })
    )
    expect(queue.queuedOf(rows('fulfilment', 1)[0]!)).toBe(0)
  })

  test('two webhooks have independent bounds', async () => {
    const queue = makeDeliveryQueue(2)
    const logged: string[] = []
    const results = await Effect.runPromise(
      runAdmitted(
        queue,
        [...rows('fulfilment', 3), ...rows('accounting', 2)],
        () => Effect.succeed('delivered'),
        { bound: 2, log: (line) => logged.push(line) }
      )
    )
    expect(results.map(({ candidate }) => candidate.id)).toEqual([
      'fulfilment-0',
      'fulfilment-1',
      'accounting-0',
      'accounting-1',
    ])
    expect(logged).toHaveLength(1)
    expect(logged[0]).toContain('"fulfilment"')
  })

  test('below the bound everything is admitted and nothing is logged', async () => {
    const queue = makeDeliveryQueue(QUEUED_PER_WEBHOOK)
    const logged: string[] = []
    const results = await Effect.runPromise(
      runAdmitted(queue, rows('fulfilment', 40), () => Effect.succeed('delivered'), {
        log: (line) => logged.push(line),
      })
    )
    expect(results).toHaveLength(40)
    expect(logged).toEqual([])
  })

  test('with one webhook full, a sweep leaves its rows due but admits another webhook’s', async () => {
    const queue = makeDeliveryQueue(3)
    const logged: string[] = []
    await Effect.runPromise(
      Effect.gen(function* () {
        const gate = yield* Deferred.make<void>()
        const receiver = blockedReceiver(queue, gate)
        const write = yield* forkAndSettle(
          runAdmitted(queue, rows('fulfilment', 3), receiver.runOne, { bound: 3 })
        )
        const swept = yield* runAdmitted(
          queue,
          [...rows('fulfilment', 2, 3), ...rows('accounting', 1)],
          () => Effect.succeed('delivered'),
          { bound: 3, log: (line) => logged.push(line) }
        )
        expect(swept.map(({ candidate }) => candidate.id)).toEqual(['accounting-0'])
        expect(logged).toEqual([
          queueFullMessage({ tableName: 'orders', webhookName: 'fulfilment', count: 2 }, 3),
        ])
        yield* Deferred.succeed(gate, undefined)
        yield* Fiber.join(write)
      })
    )
  })

  test('two concurrent writes of 60 deliveries each admit 100 in total', async () => {
    const queue = makeDeliveryQueue(QUEUED_PER_WEBHOOK)
    await Effect.runPromise(
      Effect.gen(function* () {
        const gate = yield* Deferred.make<void>()
        const receiver = blockedReceiver(queue, gate)
        const first = yield* Effect.forkChild(
          runAdmitted(queue, rows('fulfilment', 60), receiver.runOne, { log: () => undefined })
        )
        const second = yield* Effect.forkChild(
          runAdmitted(queue, rows('fulfilment', 60, 60), receiver.runOne, { log: () => undefined })
        )
        yield* Effect.sleep('10 millis')
        expect(receiver.claimed).toHaveLength(100)
        expect(receiver.peak.value).toBeLessThanOrEqual(100)
        yield* Deferred.succeed(gate, undefined)
        const admitted = [...(yield* Fiber.join(first)), ...(yield* Fiber.join(second))]
        expect(admitted).toHaveLength(100)
      })
    )
    expect(queue.queuedOf(rows('fulfilment', 1)[0]!)).toBe(0)
  })
})

/**
 * An in-memory outbox a refill reads from: every row not yet delivered and not
 * held is due, oldest (lowest index) first. Records each read it serves.
 */
const fakeOutbox = (
  all: readonly Row[],
  options: { readonly gate?: Deferred.Deferred<void> } = {}
) => {
  const delivered = new Set<string>()
  const reads: { webhook: WebhookKey; limit: number; excludeIds: readonly string[] }[] = []
  const failures = { remaining: 0 }
  const refill: Refill<Row> = {
    read: (webhook, limit, excludeIds) =>
      Effect.gen(function* () {
        reads.push({ webhook, limit, excludeIds })
        if (options.gate !== undefined) yield* Deferred.await(options.gate)
        if (failures.remaining > 0) {
          failures.remaining -= 1
          return yield* new OutboxUnreachable({ reason: 'outbox unreachable' })
        }
        return all
          .filter((row) => row.webhookName === webhook.webhookName)
          .filter((row) => !delivered.has(row.id) && !excludeIds.includes(row.id))
          .slice(0, limit)
      }),
    fork: (effect) => Effect.asVoid(Effect.forkDetach(effect)),
  }
  return { delivered, reads, failures, refill }
}

/** A receiver that answers at once and counts each delivery. */
const quickReceiver = (
  outbox: ReturnType<typeof fakeOutbox>,
  queue: DeliveryQueue,
  peak = { value: 0 }
) => {
  const counts = new Map<string, number>()
  const runOne = (row: Row) =>
    Effect.gen(function* () {
      peak.value = Math.max(peak.value, queue.queuedOf(row))
      yield* Effect.yieldNow
      counts.set(row.id, (counts.get(row.id) ?? 0) + 1)
      outbox.delivered.add(row.id)
      return 'delivered' as const
    })
  return { counts, runOne, peak }
}

const settle = Effect.sleep('30 millis')

describe('the refill: a backlogged webhook drains from the outbox as its series end', () => {
  const fulfilment: WebhookKey = { tableName: 'orders', webhookName: 'fulfilment' }

  test('admit skips a delivery already held, takes no slot for it and does not count it as left', () => {
    const queue = makeDeliveryQueue(2)
    const [first, second, third] = rows('fulfilment', 3)
    expect(queue.admit([first!, second!]).admitted).toHaveLength(2)
    const again = queue.admit([first!, second!])
    expect(again.admitted).toEqual([])
    expect(again.left).toEqual([])
    expect(queue.queuedOf(fulfilment)).toBe(2)
    expect(queue.isBacklogged(fulfilment)).toBe(false)
    expect(queue.admit([third!]).left).toEqual([{ ...fulfilment, count: 1 }])
  })

  test('only an admission that leaves deliveries marks the webhook backlogged', () => {
    const queue = makeDeliveryQueue(3)
    queue.admit(rows('fulfilment', 3))
    expect(queue.isBacklogged(fulfilment)).toBe(false)
    queue.admit(rows('fulfilment', 1, 3))
    expect(queue.isBacklogged(fulfilment)).toBe(true)
    expect(queue.isBacklogged({ tableName: 'orders', webhookName: 'accounting' })).toBe(false)
  })

  test('a series end while backlogged reads exactly the free slots, of that webhook, minus the held ids', async () => {
    const queue = makeDeliveryQueue(3)
    const all = [...rows('fulfilment', 5), ...rows('accounting', 2)]
    const outbox = fakeOutbox(all)
    await Effect.runPromise(
      Effect.gen(function* () {
        const gate = yield* Deferred.make<void>()
        const blocked = blockedReceiver(queue, gate)
        const quick = quickReceiver(outbox, queue)
        // Two series hold their slots; one ends at once.
        const holding = yield* forkAndSettle(
          runAdmitted(queue, rows('fulfilment', 2), blocked.runOne, { bound: 3 })
        )
        yield* runAdmitted(queue, rows('fulfilment', 2, 2), quick.runOne, {
          bound: 3,
          log: () => undefined,
          refill: outbox.refill,
        })
        yield* settle
        expect(outbox.reads[0]).toEqual({
          webhook: fulfilment,
          limit: 1,
          excludeIds: ['fulfilment-0', 'fulfilment-1'],
        })
        expect(outbox.reads.every((read) => read.webhook.webhookName === 'fulfilment')).toBe(true)
        yield* Deferred.succeed(gate, undefined)
        yield* Fiber.join(holding)
      })
    )
  })

  test('one read at a time per webhook; slots freed during a read are filled by the next read', async () => {
    const queue = makeDeliveryQueue(4)
    const all = rows('fulfilment', 10)
    const gate = Deferred.makeUnsafe<void>()
    const outbox = fakeOutbox(all, { gate })
    const quick = quickReceiver(outbox, queue)
    const releases = all.slice(0, 4).map(() => Deferred.makeUnsafe<void>())
    const runOne = (row: Row) => {
      const release = releases[Number(row.id.split('-')[1])]
      return release === undefined
        ? quick.runOne(row)
        : Effect.andThen(Deferred.await(release), quick.runOne(row))
    }
    const options = { bound: 4, log: () => undefined, refill: outbox.refill }
    await Effect.runPromise(
      Effect.gen(function* () {
        const write = yield* forkAndSettle(runAdmitted(queue, all.slice(0, 6), runOne, options))
        yield* Deferred.succeed(releases[0]!, undefined)
        yield* settle
        expect(outbox.reads).toHaveLength(1)
        expect(outbox.reads[0]?.limit).toBe(1)
        // Two more series end while that read is open: no second read starts.
        yield* Deferred.succeed(releases[1]!, undefined)
        yield* Deferred.succeed(releases[2]!, undefined)
        yield* settle
        expect(outbox.reads).toHaveLength(1)
        // The read comes back full, so the next one asks for the slots freed meanwhile.
        yield* Deferred.succeed(gate, undefined)
        yield* settle
        expect(outbox.reads[1]?.limit).toBeGreaterThanOrEqual(2)
        yield* Deferred.succeed(releases[3]!, undefined)
        yield* Fiber.join(write)
        yield* settle
      })
    )
    expect([...quick.counts.keys()].toSorted()).toEqual(all.map((row) => row.id).toSorted())
    expect([...quick.counts.values()].every((count) => count === 1)).toBe(true)
  })

  test('a short read clears the mark, and no further read follows', async () => {
    const queue = makeDeliveryQueue(3)
    const all = rows('fulfilment', 5)
    const outbox = fakeOutbox(all)
    const quick = quickReceiver(outbox, queue)
    await Effect.runPromise(
      Effect.gen(function* () {
        yield* runAdmitted(queue, all, quick.runOne, {
          bound: 3,
          log: () => undefined,
          refill: outbox.refill,
        })
        yield* settle
      })
    )
    expect(quick.counts.size).toBe(5)
    expect(queue.isBacklogged(fulfilment)).toBe(false)
    const reads = outbox.reads.length
    const last = outbox.reads.at(-1)
    expect(last !== undefined && last.limit > 0).toBe(true)
    await Effect.runPromise(settle)
    expect(outbox.reads).toHaveLength(reads)
  })

  test('a refill that meets a full queue logs nothing and keeps the mark', async () => {
    const queue = makeDeliveryQueue(2)
    const logged: string[] = []
    const gate = Deferred.makeUnsafe<void>()
    const all = rows('fulfilment', 6)
    const outbox = fakeOutbox(all, { gate })
    await Effect.runPromise(
      Effect.gen(function* () {
        const hold = yield* Deferred.make<void>()
        const blocked = blockedReceiver(queue, hold)
        const quick = quickReceiver(outbox, queue)
        // A write fills the queue and leaves the rest; one series ends and a refill reads.
        yield* runAdmitted(queue, all.slice(0, 3), quick.runOne, {
          bound: 2,
          log: (line) => logged.push(line),
          refill: outbox.refill,
        })
        yield* Effect.yieldNow
        // While the read is open, a concurrent write takes every free slot.
        const write = yield* forkAndSettle(
          runAdmitted(queue, rows('fulfilment', 2, 10), blocked.runOne, {
            bound: 2,
            log: (line) => logged.push(line),
          })
        )
        const before = logged.length
        yield* Deferred.succeed(gate, undefined)
        yield* settle
        expect(logged).toHaveLength(before)
        expect(queue.isBacklogged(fulfilment)).toBe(true)
        expect(queue.queuedOf(fulfilment)).toBeLessThanOrEqual(2)
        yield* Deferred.succeed(hold, undefined)
        yield* Fiber.join(write)
      })
    )
  })

  test('a failed read is logged with its cause, keeps the mark, and the next series end reads again', async () => {
    const queue = makeDeliveryQueue(2)
    const failures: { message: string; cause: unknown }[] = []
    const all = rows('fulfilment', 4)
    const outbox = fakeOutbox(all)
    outbox.failures.remaining = 1
    const quick = quickReceiver(outbox, queue)
    await Effect.runPromise(
      Effect.gen(function* () {
        const options = {
          bound: 2,
          log: () => undefined,
          logFailure: (message: string, cause: unknown) => failures.push({ message, cause }),
          refill: outbox.refill,
        }
        // The first series end's read fails; the second one's reads again.
        yield* runAdmitted(queue, all, quick.runOne, options)
        yield* settle
      })
    )
    expect(failures).toHaveLength(1)
    expect(failures[0]?.message).toContain('"fulfilment" on table "orders"')
    expect(JSON.stringify(failures[0]?.cause)).toContain('outbox unreachable')
    expect(outbox.reads.length).toBeGreaterThanOrEqual(2)
    expect(quick.counts.size).toBe(4)
  })

  test('a sweep marks a webhook whose full share it listed, at 25 and not at 24', () => {
    const queue = makeDeliveryQueue(QUEUED_PER_WEBHOOK)
    const options = { markAtListed: 25, log: () => undefined }
    Effect.runFork(runAdmitted(queue, rows('accounting', 24), () => Effect.never, options))
    expect(queue.isBacklogged({ tableName: 'orders', webhookName: 'accounting' })).toBe(false)
    Effect.runFork(runAdmitted(queue, rows('fulfilment', 25), () => Effect.never, options))
    expect(queue.isBacklogged(fulfilment)).toBe(true)
  })

  test('the queue never holds more than the bound under interleaved write, sweep and refill admissions', async () => {
    const queue = makeDeliveryQueue(QUEUED_PER_WEBHOOK)
    const all = rows('fulfilment', 400)
    const outbox = fakeOutbox(all)
    const peak = { value: 0 }
    const quick = quickReceiver(outbox, queue, peak)
    const options = { log: () => undefined, refill: outbox.refill }
    await Effect.runPromise(
      Effect.gen(function* () {
        const writes = yield* Effect.forkChild(
          Effect.forEach(
            [0, 1, 2],
            (batch) =>
              runAdmitted(queue, all.slice(batch * 90, batch * 90 + 90), quick.runOne, options),
            { concurrency: 'unbounded' }
          )
        )
        const sweep = yield* Effect.forkChild(
          runAdmitted(queue, all.slice(270, 295), quick.runOne, { ...options, markAtListed: 25 })
        )
        yield* Fiber.join(writes)
        yield* Fiber.join(sweep)
        yield* Effect.sleep('100 millis')
      })
    )
    expect(peak.value).toBeLessThanOrEqual(QUEUED_PER_WEBHOOK)
    expect(quick.counts.size).toBe(400)
    expect([...quick.counts.values()].every((count) => count === 1)).toBe(true)
    expect(queue.queuedOf(fulfilment)).toBe(0)
  })

  test('the full-queue line says how many deliveries were left in the outbox', () => {
    expect(queueFullMessage({ ...fulfilment, count: 7 }, 100)).toBe(
      '[webhooks] delivery queue full for webhook "fulfilment" on table "orders": 100 deliveries queued, 7 left in the outbox'
    )
  })

  test('a write’s run returns without waiting for the refills its series started', async () => {
    const queue = makeDeliveryQueue(2)
    const gate = Deferred.makeUnsafe<void>()
    const outbox = fakeOutbox(rows('fulfilment', 5), { gate })
    const quick = quickReceiver(outbox, queue)
    const results = await Effect.runPromise(
      runAdmitted(queue, rows('fulfilment', 5), quick.runOne, {
        bound: 2,
        log: () => undefined,
        refill: outbox.refill,
      }).pipe(Effect.timeoutOption('1 second'))
    )
    expect(results._tag).toBe('Some')
    await Effect.runPromise(settle)
    // The refill is still held open on its read, and the write's run had returned.
    expect(outbox.reads).toHaveLength(1)
    expect(quick.counts.size).toBe(2)
    await Effect.runPromise(Effect.andThen(Deferred.succeed(gate, undefined), settle))
    expect(quick.counts.size).toBe(5)
  })

  test('a mark is cleared only by a read that started after it', () => {
    const queue = makeDeliveryQueue(2)
    queue.markBacklogged(fulfilment)
    const read = queue.backlogMarkOf(fulfilment)
    queue.markBacklogged(fulfilment)
    queue.clearBacklogged(fulfilment, read)
    expect(queue.isBacklogged(fulfilment)).toBe(true)
    queue.clearBacklogged(fulfilment, queue.backlogMarkOf(fulfilment))
    expect(queue.isBacklogged(fulfilment)).toBe(false)
  })

  test('a write that leaves deliveries while a refill reads keeps the webhook backlogged after a short read', async () => {
    const queue = makeDeliveryQueue(3)
    const store: Row[] = [...rows('fulfilment', 2)]
    const delivered = new Set<string>()
    const gate = Deferred.makeUnsafe<void>()
    const reads = { count: 0 }
    // The read sees the outbox as it was when it started, as a database read does.
    const refill: Refill<Row> = {
      read: (_webhook, limit, excludeIds) =>
        Effect.gen(function* () {
          reads.count += 1
          const seen = store
            .filter((row) => !delivered.has(row.id) && !excludeIds.includes(row.id))
            .slice(0, limit)
          if (reads.count === 1) yield* Deferred.await(gate)
          return seen
        }),
      fork: (effect) => Effect.asVoid(Effect.forkDetach(effect)),
    }
    const runOne = (row: Row) =>
      Effect.sync(() => {
        delivered.add(row.id)
        return 'delivered' as const
      })
    const options = { bound: 3, log: () => undefined, refill }
    await Effect.runPromise(
      Effect.gen(function* () {
        queue.markBacklogged(fulfilment)
        // fulfilment-0 ends; its refill reads [fulfilment-1], short, and waits.
        yield* runAdmitted(queue, store.slice(0, 1), runOne, options)
        yield* settle
        expect(reads.count).toBe(1)
        // Meanwhile a write fills the queue, leaves one delivery and ends.
        const burst = rows('fulfilment', 4, 10)
        store.push(...burst)
        const write = yield* runAdmitted(queue, burst, runOne, options)
        expect(write).toHaveLength(3)
        // Its series' refills find the first read still open, and read nothing.
        yield* settle
        expect(reads.count).toBe(1)
        yield* Deferred.succeed(gate, undefined)
        yield* settle
      })
    )
    expect(delivered.has('fulfilment-1')).toBe(true)
    expect(delivered.has('fulfilment-13')).toBe(true)
    expect(queue.isBacklogged(fulfilment)).toBe(false)
  })

  test('an interrupted series starts no refill', async () => {
    const queue = makeDeliveryQueue(1)
    const outbox = fakeOutbox(rows('fulfilment', 3))
    const hold = Deferred.makeUnsafe<void>()
    const blocked = blockedReceiver(queue, hold)
    await Effect.runPromise(
      Effect.gen(function* () {
        const run = yield* forkAndSettle(
          runAdmitted(queue, rows('fulfilment', 3), blocked.runOne, {
            bound: 1,
            log: () => undefined,
            refill: outbox.refill,
          })
        )
        expect(queue.isBacklogged(fulfilment)).toBe(true)
        yield* Fiber.interrupt(run)
        yield* settle
      })
    )
    expect(queue.queuedOf(fulfilment)).toBe(0)
    expect(outbox.reads).toHaveLength(0)
    expect(queue.isBacklogged(fulfilment)).toBe(true)
  })
})
