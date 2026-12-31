/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { isBucketUploadRoute, startUploadDeadline, type DeadlineTimers } from './upload-deadline'

/** A clock a test moves by hand: each timer fires once its time is reached. */
const manualClock = () => {
  const state = { now: 0, next: 0 }
  const pending = new Map<number, { readonly at: number; readonly fire: () => void }>()
  const timers: DeadlineTimers = {
    set: (fire, ms) => {
      state.next += 1
      pending.set(state.next, { at: state.now + ms, fire })
      return state.next
    },
    clear: (handle) => {
      pending.delete(handle as number)
    },
  }
  const advance = (ms: number): void => {
    state.now += ms
    const due = [...pending.entries()].filter(([, timer]) => timer.at <= state.now)
    due.forEach(([handle, timer]) => {
      if (!pending.has(handle)) return
      pending.delete(handle)
      timer.fire()
    })
  }
  return { timers, advance, pendingCount: () => pending.size }
}

describe('isBucketUploadRoute', () => {
  test('names the multipart upload and the signed upload', () => {
    expect(isBucketUploadRoute('POST', '/api/buckets/uploads/files')).toBe(true)
    expect(isBucketUploadRoute('PUT', '/api/buckets/uploads/signed')).toBe(true)
  })

  test('leaves every other call on those prefixes to the general deadline', () => {
    expect(isBucketUploadRoute('GET', '/api/buckets/uploads/files')).toBe(false)
    expect(isBucketUploadRoute('GET', '/api/buckets/uploads/files/a.png')).toBe(false)
    expect(isBucketUploadRoute('GET', '/api/buckets/uploads/signed')).toBe(false)
    expect(isBucketUploadRoute('POST', '/api/buckets/uploads/sign')).toBe(false)
    expect(isBucketUploadRoute('POST', '/api/tables/notes/records')).toBe(false)
  })
})

describe('startUploadDeadline', () => {
  test('cuts an upload that receives nothing for the stall delay', () => {
    const clock = manualClock()
    const cuts: string[] = []
    const deadline = startUploadDeadline({
      stallMs: 2000,
      ceilingMs: 600_000,
      onCut: () => cuts.push('cut'),
      timers: clock.timers,
    })
    clock.advance(1999)
    expect(cuts).toEqual([])
    clock.advance(1)
    expect(cuts).toEqual(['cut'])
    expect(deadline.signal.aborted).toBe(true)
  })

  test('re-arms the stall timer with each slice, so a steady upload is never stalled', () => {
    const clock = manualClock()
    const cuts: string[] = []
    const deadline = startUploadDeadline({
      stallMs: 2000,
      ceilingMs: 600_000,
      onCut: () => cuts.push('cut'),
      timers: clock.timers,
    })
    // A 64 KiB slice every 400 ms for twenty seconds: ten times the stall delay.
    Array.from({ length: 50 }).forEach(() => {
      clock.advance(400)
      deadline.arrived(64 * 1024)
    })
    expect(cuts).toEqual([])
    // Then silence: cut one full stall delay after the last slice.
    clock.advance(1999)
    expect(cuts).toEqual([])
    clock.advance(1)
    expect(cuts).toEqual(['cut'])
  })

  test('a trickle below 1 KiB per second of the stall delay is cut as if silent', () => {
    const clock = manualClock()
    const cuts: string[] = []
    const deadline = startUploadDeadline({
      stallMs: 3000,
      ceilingMs: 600_000,
      onCut: () => cuts.push('cut'),
      timers: clock.timers,
    })
    // One byte every 500 ms: never silent, never 3 KiB in 3 s.
    Array.from({ length: 5 }).forEach(() => {
      clock.advance(500)
      deadline.arrived(1)
    })
    clock.advance(500)
    expect(cuts).toEqual(['cut'])
  })

  test('slices that add up to the floor re-arm the stall timer, however small each is', () => {
    const clock = manualClock()
    const cuts: string[] = []
    const deadline = startUploadDeadline({
      stallMs: 2000,
      ceilingMs: 600_000,
      onCut: () => cuts.push('cut'),
      timers: clock.timers,
    })
    // 512 bytes every 250 ms is 2 KiB a second: the 2 KiB floor is reached every second.
    Array.from({ length: 40 }).forEach(() => {
      clock.advance(250)
      deadline.arrived(512)
    })
    expect(cuts).toEqual([])
  })

  test('cuts at the ceiling however steadily the slices arrive', () => {
    const clock = manualClock()
    const cuts: string[] = []
    const deadline = startUploadDeadline({
      stallMs: 60_000,
      ceilingMs: 3000,
      onCut: () => cuts.push('cut'),
      timers: clock.timers,
    })
    Array.from({ length: 5 }).forEach(() => {
      clock.advance(500)
      deadline.arrived(64 * 1024)
    })
    expect(cuts).toEqual([])
    clock.advance(500)
    expect(cuts).toEqual(['cut'])
  })

  test('stops the stall timer once the body has ended, leaving the ceiling', () => {
    const clock = manualClock()
    const cuts: string[] = []
    const deadline = startUploadDeadline({
      stallMs: 2000,
      ceilingMs: 10_000,
      onCut: () => cuts.push('cut'),
      timers: clock.timers,
    })
    deadline.ended()
    clock.advance(9999)
    expect(cuts).toEqual([])
    clock.advance(1)
    expect(cuts).toEqual(['cut'])
  })

  test('the ceiling firing after the body ended aborts the signal the route checks before it stores', () => {
    const clock = manualClock()
    const deadline = startUploadDeadline({
      stallMs: 2000,
      ceilingMs: 10_000,
      onCut: () => undefined,
      timers: clock.timers,
    })
    deadline.ended()
    expect(deadline.signal.aborted).toBe(false)
    clock.advance(10_000)
    expect(deadline.signal.aborted).toBe(true)
  })

  test('cuts once, and clears every timer when the request has answered', () => {
    const clock = manualClock()
    const cuts: string[] = []
    startUploadDeadline({
      stallMs: 1000,
      ceilingMs: 1000,
      onCut: () => cuts.push('cut'),
      timers: clock.timers,
    })
    clock.advance(1000)
    expect(cuts).toEqual(['cut'])
    expect(clock.pendingCount()).toBe(0)

    const answered = startUploadDeadline({
      stallMs: 1000,
      ceilingMs: 5000,
      onCut: () => cuts.push('late'),
      timers: clock.timers,
    })
    answered.stop()
    expect(clock.pendingCount()).toBe(0)
    clock.advance(10_000)
    expect(cuts).toEqual(['cut'])
  })
})
