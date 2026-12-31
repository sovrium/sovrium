/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  MIN_RETRY_AFTER_SECONDS,
  makeRequestAdmissionQueue,
  type AdmissionOutcome,
} from './request-admission-queue'

const LONG = 60_000

const admitted = (outcome: AdmissionOutcome) => {
  if (outcome._tag !== 'admitted') throw new Error(`expected admitted, got ${outcome._tag}`)
  return outcome
}

/** Resolve `promise`'s settlement into a flag, so a test can ask whether it settled yet. */
const track = (promise: Promise<AdmissionOutcome>) => {
  const seen: { outcome?: AdmissionOutcome } = {}
  void promise.then((outcome) => {
    seen.outcome = outcome
  })
  return seen
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('request admission queue', () => {
  test('admits up to the active bound at once, then refuses at once when none may wait', async () => {
    const queue = makeRequestAdmissionQueue({ maxActive: 1, maxQueued: 0 })
    const first = admitted(
      await queue.enter({ place: 'own-action', write: false }, { maxWaitMs: LONG })
    )
    const second = await queue.enter({ place: 'own-action', write: false }, { maxWaitMs: LONG })
    expect(second._tag).toBe('busy')
    expect(second._tag === 'busy' && second.retryAfterSeconds).toBeGreaterThanOrEqual(
      MIN_RETRY_AFTER_SECONDS
    )
    expect(queue.figures().refused['own-action']).toBe(1)
    first.leave()
    expect(queue.figures().active).toBe(0)
  })

  test('a turn goes to the highest class waiting, the first arrived among equals', async () => {
    const queue = makeRequestAdmissionQueue({ maxActive: 1, maxQueued: 3 })
    const first = admitted(
      await queue.enter({ place: 'page-load', write: false }, { maxWaitMs: LONG })
    )
    const exportRead = track(queue.enter({ place: 'export', write: false }, { maxWaitMs: LONG }))
    const pageA = track(queue.enter({ place: 'page-load', write: false }, { maxWaitMs: LONG }))
    const pageB = track(queue.enter({ place: 'page-load', write: false }, { maxWaitMs: LONG }))
    expect(queue.figures().queued).toEqual({
      'own-action': 0,
      'page-load': 2,
      'background-refresh': 0,
      export: 1,
    })
    first.leave()
    await tick()
    expect(pageA.outcome?._tag).toBe('admitted')
    expect(pageB.outcome).toBeUndefined()
    expect(exportRead.outcome).toBeUndefined()
  })

  test('a full queue: a higher class takes the place of the lowest waiting, which is answered busy', async () => {
    const queue = makeRequestAdmissionQueue({ maxActive: 1, maxQueued: 1 })
    admitted(await queue.enter({ place: 'own-action', write: false }, { maxWaitMs: LONG }))
    const exportRead = track(queue.enter({ place: 'export', write: false }, { maxWaitMs: LONG }))
    const page = track(queue.enter({ place: 'page-load', write: false }, { maxWaitMs: LONG }))
    await tick()
    expect(exportRead.outcome?._tag).toBe('busy')
    expect(page.outcome).toBeUndefined()
    // Nothing waiting ranks below a second export: it is answered busy at once.
    expect((await queue.enter({ place: 'export', write: false }, { maxWaitMs: LONG }))._tag).toBe(
      'busy'
    )
    expect(queue.figures().refused.export).toBe(2)
  })

  test('a write takes the place of a waiting read of any class, and a waiting write is never given up', async () => {
    const queue = makeRequestAdmissionQueue({ maxActive: 1, maxQueued: 1 })
    const first = admitted(
      await queue.enter({ place: 'own-action', write: false }, { maxWaitMs: LONG })
    )
    const read = track(queue.enter({ place: 'own-action', write: false }, { maxWaitMs: LONG }))
    const write = track(queue.enter({ place: 'own-action', write: true }, { maxWaitMs: LONG }))
    await tick()
    expect(read.outcome?._tag).toBe('busy')
    // A read arriving now finds only a write waiting: it is answered busy, the write stays.
    expect(
      (await queue.enter({ place: 'own-action', write: false }, { maxWaitMs: LONG }))._tag
    ).toBe('busy')
    first.leave()
    await tick()
    expect(write.outcome?._tag).toBe('admitted')
  })

  test('a waiting request whose reader left is dropped, and one that waited too long is answered busy', async () => {
    const queue = makeRequestAdmissionQueue({ maxActive: 1, maxQueued: 2 })
    admitted(await queue.enter({ place: 'own-action', write: false }, { maxWaitMs: LONG }))
    const reader = new AbortController()
    const left = queue.enter(
      { place: 'page-load', write: false },
      { gone: reader.signal, maxWaitMs: LONG }
    )
    reader.abort()
    expect((await left)._tag).toBe('gone')
    const late = await queue.enter({ place: 'page-load', write: false }, { maxWaitMs: 5 })
    expect(late._tag).toBe('busy')
    expect(queue.figures().queued['page-load']).toBe(0)
  })

  test('a turn given back twice frees one turn only', async () => {
    const queue = makeRequestAdmissionQueue({ maxActive: 2, maxQueued: 0 })
    const first = admitted(
      await queue.enter({ place: 'own-action', write: false }, { maxWaitMs: LONG })
    )
    admitted(await queue.enter({ place: 'own-action', write: false }, { maxWaitMs: LONG }))
    first.leave()
    first.leave()
    expect(queue.figures().active).toBe(1)
  })

  test('under any mix of arrivals, departures and readers leaving, no turn leaks and a write is never given up', async () => {
    // A small seeded generator: the same mix every run.
    const seed = { value: 7 }
    const random = (): number => {
      seed.value = (seed.value * 1_103_515_245 + 12_345) % 2_147_483_648
      return seed.value / 2_147_483_648
    }
    const places = ['own-action', 'page-load', 'background-refresh', 'export'] as const
    const bounds = { maxActive: 3, maxQueued: 4 }
    const queue = makeRequestAdmissionQueue(bounds)
    const atWork: Array<() => void> = []
    const readers: AbortController[] = []
    interface Entry {
      readonly write: boolean
      readonly lineFullOfWrites: boolean
      outcome?: AdmissionOutcome
    }
    const entries: Entry[] = []
    for (let step = 0; step < 400; step += 1) {
      const roll = random()
      if (roll < 0.55) {
        const write = random() < 0.3
        const reader = new AbortController()
        readers.push(reader)
        const inLine = entries.filter((entry) => entry.outcome === undefined)
        const entry: Entry = {
          write,
          lineFullOfWrites:
            inLine.length >= bounds.maxQueued && inLine.every((waiting) => waiting.write),
        }
        entries.push(entry)
        void queue
          .enter(
            { place: places[Math.floor(random() * places.length)] ?? 'export', write },
            { gone: reader.signal, maxWaitMs: LONG }
          )
          .then((outcome) => {
            entry.outcome = outcome
            if (outcome._tag === 'admitted') atWork.push(outcome.leave)
          })
      } else if (roll < 0.85) {
        atWork.splice(Math.floor(random() * atWork.length), 1)[0]?.()
      } else {
        readers[Math.floor(random() * readers.length)]?.abort()
      }
      await tick()
      const figures = queue.figures()
      const waiting = Object.values(figures.queued).reduce((sum, count) => sum + count, 0)
      expect(figures.active).toBeLessThanOrEqual(bounds.maxActive)
      expect(figures.active).toBe(atWork.length)
      expect(waiting).toBe(entries.filter((entry) => entry.outcome === undefined).length)
      expect(waiting).toBeLessThanOrEqual(bounds.maxQueued)
      // A request waits only while every turn is taken.
      if (waiting > 0) expect(figures.active).toBe(bounds.maxActive)
    }
    // A write is answered busy only on arrival at a line full of writes, never once it has a place.
    const writes = entries.filter((entry) => entry.write)
    expect(writes.length).toBeGreaterThan(50)
    expect(writes.every((entry) => entry.outcome?._tag !== 'busy' || entry.lineFullOfWrites)).toBe(
      true
    )
    expect(entries.some((entry) => !entry.write && entry.outcome?._tag === 'busy')).toBe(true)
    // Every reader still waiting leaves and everyone at work leaves: nothing is held.
    readers.forEach((reader) => reader.abort())
    await tick()
    atWork.splice(0).forEach((leave) => leave())
    await tick()
    expect(queue.figures().active).toBe(0)
    expect(Object.values(queue.figures().queued).every((count) => count === 0)).toBe(true)
  })

  test('refuses a request at once whatever its turn, counted with its class, holding no turn', async () => {
    const queue = makeRequestAdmissionQueue({ maxActive: 4, maxQueued: 4 })
    const refused = queue.refuse({ place: 'own-action', write: false })
    expect(refused._tag).toBe('busy')
    expect(refused.retryAfterSeconds).toBeGreaterThanOrEqual(MIN_RETRY_AFTER_SECONDS)
    expect(queue.figures().refused['own-action']).toBe(1)
    expect(queue.figures().active).toBe(0)
    admitted(await queue.enter({ place: 'own-action', write: false }, { maxWaitMs: LONG }))
  })

  test('reads of any class take every turn: the database keeps the writes’ share, not the line', async () => {
    const queue = makeRequestAdmissionQueue({ maxActive: 2, maxQueued: 0 })
    admitted(await queue.enter({ place: 'page-load', write: false }, { maxWaitMs: LONG }))
    admitted(await queue.enter({ place: 'export', write: false }, { maxWaitMs: LONG }))
    expect(queue.figures().active).toBe(2)
  })
})
