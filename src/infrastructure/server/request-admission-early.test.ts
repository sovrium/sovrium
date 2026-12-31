/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  MIN_TURNS_FOR_RATE,
  outOfReach,
  serviceRate,
  makeRequestAdmissionQueue,
  type AdmissionClock,
  type AdmissionOutcome,
  type AdmissionRequest,
} from './request-admission-queue'

/** A clock under the test's hand: time moves only when it says, and its timers with it. */
const handClock = () => {
  const state = { now: 0 }
  const timers: Array<{ at: number; act: () => void; live: boolean }> = []
  const clock: AdmissionClock = {
    now: () => state.now,
    after: (ms, act) => {
      const timer = { at: state.now + ms, act, live: true }
      timers.push(timer)
      return () => {
        timer.live = false
      }
    },
  }
  const advance = async (ms: number): Promise<void> => {
    const target = state.now + ms
    for (;;) {
      const due = timers
        .filter((timer) => timer.live && timer.at <= target)
        .sort((a, b) => a.at - b.at)[0]
      if (due === undefined) break
      due.live = false
      state.now = due.at
      due.act()
      await Promise.resolve()
    }
    state.now = target
    await Promise.resolve()
  }
  return { clock, advance }
}

const track = (promise: Promise<AdmissionOutcome>) => {
  const seen: { outcome?: AdmissionOutcome } = {}
  void promise.then((outcome) => {
    seen.outcome = outcome
  })
  return seen
}

const leaveOf = (outcome: AdmissionOutcome | undefined): (() => void) => {
  if (outcome?._tag !== 'admitted')
    throw new Error(`expected admitted, got ${String(outcome?._tag)}`)
  return outcome.leave
}

const OWN: AdmissionRequest = { place: 'own-action', write: false }
const WRITE: AdmissionRequest = { place: 'own-action', write: true }
const PAGE: AdmissionRequest = { place: 'page-load', write: false, early: true }

/**
 * One turn, nine requests through it, each at work 100 ms while the others
 * wait: nine turns given back while full, ten a second.
 */
const warmedUp = async () => {
  const { clock, advance } = handClock()
  const queue = makeRequestAdmissionQueue({ maxActive: 1, maxQueued: 64 }, clock)
  const first = track(queue.enter(OWN, { maxWaitMs: 60_000 }))
  await Promise.resolve()
  const rest = Array.from({ length: 8 }, () => track(queue.enter(OWN, { maxWaitMs: 60_000 })))
  const all = [first, ...rest]
  for (const entry of all) {
    await advance(100)
    leaveOf(entry.outcome)()
    await Promise.resolve()
  }
  return { queue, clock, advance }
}

describe('the service rate', () => {
  test('is unknown before the minimum of turns given back while full', () => {
    expect(serviceRate([100, 200], MIN_TURNS_FOR_RATE - 1, 1000)).toBeUndefined()
  })

  test('counts the turns given back over the last five seconds of full time', () => {
    const stamps = [100, 200, 300, 400, 500, 600, 700, 800]
    expect(serviceRate(stamps, 8, 800)).toBe(10)
    // Five seconds later, full the whole time: four of them left the window.
    expect(serviceRate(stamps, 8, 5450)).toBeCloseTo(4 / 5)
    // A line that stopped moving gives no turn back.
    expect(serviceRate(stamps, 8, 6000)).toBe(0)
  })

  test('a request is out of reach when its turns cannot be given back before its wait runs out', () => {
    expect(outOfReach(2, 10, 1000)).toBe(false)
    expect(outOfReach(13, 10, 1000)).toBe(true)
    expect(outOfReach(1, 0, 60_000)).toBe(true)
  })
})

describe('refusing early', () => {
  test('a server that has just started refuses no page load early: each waits to its deadline', async () => {
    const { clock, advance } = handClock()
    const queue = makeRequestAdmissionQueue({ maxActive: 1, maxQueued: 8 }, clock)
    const holder = track(queue.enter(OWN, { maxWaitMs: 60_000 }))
    await Promise.resolve()
    const pages = Array.from({ length: 3 }, () => track(queue.enter(PAGE, { maxWaitMs: 2000 })))
    await advance(1999)
    expect(pages.every((page) => page.outcome === undefined)).toBe(true)
    await advance(1)
    expect(pages.every((page) => page.outcome?._tag === 'busy')).toBe(true)
    expect(queue.figures().refusedEarly['page-load']).toBe(0)
    expect(queue.figures().refused['page-load']).toBe(3)
    leaveOf(holder.outcome)()
  })

  test('page loads in a line that stops moving are refused before their wait runs out, a write keeps its place', async () => {
    const { queue, advance } = await warmedUp()
    const holder = track(queue.enter(OWN, { maxWaitMs: 60_000 }))
    await Promise.resolve()
    const write = track(queue.enter(WRITE, { maxWaitMs: 60_000 }))
    const pages = Array.from({ length: 3 }, () => track(queue.enter(PAGE, { maxWaitMs: 20_000 })))
    // While the turns given back are within the window, the line still reaches them.
    await advance(1000)
    expect(pages.every((page) => page.outcome === undefined)).toBe(true)
    // The line has not moved for five seconds of full time: none of them can be reached.
    await advance(5000)
    expect(pages.every((page) => page.outcome?._tag === 'busy')).toBe(true)
    expect(queue.figures().refusedEarly['page-load']).toBe(3)
    expect(queue.figures().refused['page-load']).toBe(3)
    expect(write.outcome).toBeUndefined()
    // The line moves: the write is served.
    leaveOf(holder.outcome)()
    await Promise.resolve()
    expect(write.outcome?._tag).toBe('admitted')
    expect(queue.figures().refusedEarly['own-action']).toBe(0)
  })

  test('on arrival, a page load the line cannot reach within its wait is refused at once', async () => {
    const { queue, advance } = await warmedUp()
    const holder = track(queue.enter(OWN, { maxWaitMs: 60_000 }))
    await Promise.resolve()
    // Twelve of the reader's own actions wait ahead of any page load: 1.3 s at ten a second.
    Array.from({ length: 12 }, () => queue.enter(OWN, { maxWaitMs: 60_000 }))
    const hurried = await queue.enter(PAGE, { maxWaitMs: 1000 })
    expect(hurried._tag).toBe('busy')
    expect(queue.figures().refusedEarly['page-load']).toBe(1)
    // One with time enough waits its turn.
    const patient = track(queue.enter(PAGE, { maxWaitMs: 5000 }))
    await advance(10)
    expect(patient.outcome).toBeUndefined()
    expect(queue.figures().queued['page-load']).toBe(1)
    leaveOf(holder.outcome)()
  })

  test('the lowest class and the last arrived are refused first', async () => {
    const { queue, advance } = await warmedUp()
    const holder = track(queue.enter(OWN, { maxWaitMs: 60_000 }))
    await Promise.resolve()
    const background = track(
      queue.enter({ place: 'background-refresh', write: false, early: true }, { maxWaitMs: 7000 })
    )
    const page = track(queue.enter(PAGE, { maxWaitMs: 60_000 }))
    // The rate falls as the turns leave the window: the refresh, behind the page and with
    // the shorter wait, is out of reach first; the page still has time.
    await advance(4950)
    expect(background.outcome?._tag).toBe('busy')
    expect(page.outcome).toBeUndefined()
    await advance(1000)
    expect(page.outcome?._tag).toBe('busy')
    leaveOf(holder.outcome)()
  })
})
