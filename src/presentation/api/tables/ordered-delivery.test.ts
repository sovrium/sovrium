/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  judgedPerBurst,
  orderedDelivery,
  STANDING_BURST_MS,
  STANDING_UNDER_STAMP_MS,
} from './ordered-delivery'

/** A connection recording what it was sent, and whether it was closed. */
const connection = (failOn?: string) => {
  const sent: string[] = []
  const closes = { count: 0 }
  return {
    sent,
    closes,
    target: {
      send: (message: string) => {
        if (message === failOn) throw new Error('the socket is gone')
        sent.push(message)
      },
      close: () => {
        closes.count += 1
      },
    },
  }
}

/** A standing that always holds. */
const standing = async () => true

/** Let every pending delivery settle. */
const settle = () => Bun.sleep(20)

describe('a delivery that throws', () => {
  test('closes that connection only, and every other connection gets every later change', async () => {
    const failing = connection('second')
    const healthy = connection()
    const toFailing = orderedDelivery({ ...failing.target, standing })
    const toHealthy = orderedDelivery({ ...healthy.target, standing })
    for (const message of ['first', 'second', 'third']) {
      toFailing(message)
      toHealthy(message)
    }
    await settle()
    expect(failing.sent).toEqual(['first'])
    expect(failing.closes.count).toBe(1)
    expect(healthy.sent).toEqual(['first', 'second', 'third'])
    expect(healthy.closes.count).toBe(0)
  })

  test('with no standing to judge, it closes the connection the same way', () => {
    const failing = connection('second')
    const deliver = orderedDelivery(failing.target)
    deliver('first')
    deliver('second')
    deliver('third')
    expect(failing.sent).toEqual(['first'])
    expect(failing.closes.count).toBe(1)
  })

  test('a standing that cannot be read closes the connection', async () => {
    const reader = connection()
    const deliver = orderedDelivery({
      ...reader.target,
      standing: async () => {
        throw new Error('the database is gone')
      },
    })
    deliver('first')
    await settle()
    expect(reader.sent).toEqual([])
    expect(reader.closes.count).toBe(1)
  })

  test('a slow standing on one connection never delays another', async () => {
    const slow = connection()
    const fast = connection()
    const never = orderedDelivery({ ...slow.target, standing: () => new Promise(() => undefined) })
    const quick = orderedDelivery({ ...fast.target, standing: async () => true })
    never('held')
    quick('sent')
    await settle()
    expect(fast.sent).toEqual(['sent'])
    expect(slow.sent).toEqual([])
  })
})

describe('the changes waiting on a connection', () => {
  test('are kept in the order they came', async () => {
    const reader = connection()
    const delays = [30, 0, 10]
    const deliver = orderedDelivery({
      ...reader.target,
      standing: () => Bun.sleep(delays.shift() ?? 0).then(() => true),
    })
    ;['first', 'second', 'third'].forEach(deliver)
    await Bun.sleep(80)
    expect(reader.sent).toEqual(['first', 'second', 'third'])
  })

  test('past the bound, the connection is closed rather than queued further', async () => {
    const reader = connection()
    const deliver = orderedDelivery({
      ...reader.target,
      standing: () => new Promise(() => undefined),
      bound: 3,
    })
    ;['a', 'b', 'c'].forEach(deliver)
    expect(reader.closes.count).toBe(0)
    deliver('d')
    expect(reader.closes.count).toBe(1)
    deliver('e')
    expect(reader.closes.count).toBe(1)
  })

  test('an account that no longer stands closes the connection and is sent nothing more', async () => {
    const reader = connection()
    const answers = [true, false, true]
    const deliver = orderedDelivery({
      ...reader.target,
      standing: async () => answers.shift() ?? true,
    })
    ;['first', 'second', 'third'].forEach(deliver)
    await settle()
    expect(reader.sent).toEqual(['first'])
    expect(reader.closes.count).toBe(1)
  })
})

/** A standing that counts its database reads, answering `stands`. */
const counting = (stands: { value: boolean }) => {
  const reads = { count: 0 }
  return {
    reads,
    standing: async () => {
      reads.count += 1
      return stands.value
    },
  }
}

describe('the standing, judged once per burst', () => {
  test('a burst of a hundred changes costs one read of the standing', async () => {
    const clock = { now: 1000 }
    const stands = { value: true }
    const fake = counting(stands)
    const sent = connection()
    const deliver = orderedDelivery({
      ...sent.target,
      standing: judgedPerBurst(fake.standing, { now: () => clock.now }),
    })
    Array.from({ length: 100 }, (_, index) => `change ${index}`).forEach((change) => {
      clock.now += 1
      deliver(change)
    })
    await settle()
    expect(sent.sent).toHaveLength(100)
    expect(fake.reads.count).toBe(1)
  })

  test('a change after the window is judged afresh, and a revocation is seen there', async () => {
    const clock = { now: 1000 }
    const stands = { value: true }
    const fake = counting(stands)
    const sent = connection()
    const deliver = orderedDelivery({
      ...sent.target,
      standing: judgedPerBurst(fake.standing, { now: () => clock.now }),
    })
    deliver('first')
    await settle()
    stands.value = false
    clock.now += STANDING_BURST_MS
    deliver('second')
    await settle()
    expect(fake.reads.count).toBe(2)
    expect(sent.sent).toEqual(['first'])
    expect(sent.closes.count).toBe(1)
  })
})

/**
 * The standing under the identity stamp. The bound a revocation is held to:
 * it is seen at the first change after this server reads the moved stamp,
 * which every signed-in request does with its session; a move no request of
 * this server has read yet is seen at the first change once the kept
 * judgement is older than the connections' re-check interval (30 s).
 */
describe('the standing, under an identity stamp that has not moved', () => {
  test('1,000 changes over five seconds with the stamp unchanged cost no read of the standing after the first', async () => {
    const clock = { now: 1000 }
    const fake = counting({ value: true })
    const standing = judgedPerBurst(fake.standing, { now: () => clock.now, stamp: () => 41 })
    const verdicts = await Array.from({ length: 1000 }).reduce<Promise<boolean[]>>(
      async (so, _) => {
        const done = await so
        clock.now += 5
        return [...done, await standing()]
      },
      Promise.resolve([])
    )
    expect(clock.now - 1000).toBe(5000)
    expect(verdicts.every(Boolean)).toBe(true)
    expect(fake.reads.count).toBe(1)
  })

  test('a moved stamp is judged at the very next change, inside a burst too, and a revocation closes the connection there', async () => {
    const clock = { now: 1000 }
    const stamp = { value: 41 }
    const stands = { value: true }
    const fake = counting(stands)
    const sent = connection()
    const deliver = orderedDelivery({
      ...sent.target,
      standing: judgedPerBurst(fake.standing, { now: () => clock.now, stamp: () => stamp.value }),
    })
    deliver('first')
    await settle()
    // Her address leaves the listed domains: the write moves the stamp, read 10 ms later.
    stands.value = false
    stamp.value = 42
    clock.now += 10
    deliver('second')
    await settle()
    expect(fake.reads.count).toBe(2)
    expect(sent.sent).toEqual(['first'])
    expect(sent.closes.count).toBe(1)
  })

  test('a move no request has read yet is seen once the kept judgement is older than the re-check interval', async () => {
    const clock = { now: 1000 }
    const stands = { value: true }
    const fake = counting(stands)
    const standing = judgedPerBurst(fake.standing, { now: () => clock.now, stamp: () => 41 })
    expect(await standing()).toBe(true)
    stands.value = false
    clock.now += STANDING_UNDER_STAMP_MS - 1
    expect(await standing()).toBe(true)
    clock.now += 1
    expect(await standing()).toBe(false)
    expect(fake.reads.count).toBe(2)
  })

  test('with no stamp to compare (sessions the stamp does not vouch for), the standing is read once per burst', async () => {
    const clock = { now: 1000 }
    const fake = counting({ value: true })
    const standing = judgedPerBurst(fake.standing, { now: () => clock.now, stamp: () => undefined })
    await standing()
    clock.now += STANDING_BURST_MS - 1
    await standing()
    clock.now += 1
    await standing()
    expect(fake.reads.count).toBe(2)
  })
})
