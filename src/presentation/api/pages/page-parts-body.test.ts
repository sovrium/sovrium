/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { PageReadEndedError, pageReadWidth } from '@/presentation/api/runtime/page-read-width'
import { partsBody, partsEnd, TURN_BACKSTOP_MS, turnBackstopMs } from './page-parts-body'
import type { Context } from 'hono'

/** A request whose admission turn is counted: taken, and given back. */
const admitted = () => {
  const turn = { held: 0, released: 0 }
  const hold = () => {
    turn.held += 1
    return () => {
      turn.released += 1
    }
  }
  const c = { get: () => hold } as unknown as Context
  return { c, turn }
}

/** A clock the test moves: what is scheduled, and what is still pending. */
const manualClock = () => {
  const timers: { fire: () => void; ms: number; cleared: boolean }[] = []
  const schedule = (fire: () => void, ms: number) => {
    const timer = { fire, ms, cleared: false }
    timers.push(timer)
    return () => {
      timer.cleared = true
    }
  }
  return { timers, schedule }
}

/** Read every part written to `stream` until it closes. */
const readAll = async (stream: ReadableStream<Uint8Array>): Promise<string> =>
  new Response(stream).text()

describe('a page sent in parts', () => {
  test('holds its turn past the first part, and gives it back with its last', async () => {
    const { c, turn } = admitted()
    const clock = manualClock()
    const ends = partsEnd(c, undefined, clock.schedule)
    const body = partsBody(ends)
    expect(turn).toEqual({ held: 1, released: 0 })
    body.write('<p>frame</p>', false)
    ends.streaming()
    expect(turn.released).toBe(0)
    body.write('<p>late</p>', true)
    expect(await readAll(body.stream)).toBe('<p>frame</p><p>late</p>')
    expect(turn.released).toBe(1)
    // The backstop is cleared with the end: no timer is left running.
    expect(clock.timers.map(({ ms, cleared }) => ({ ms, cleared }))).toEqual([
      { ms: TURN_BACKSTOP_MS, cleared: true },
    ])
  })

  test('a reader who closes the stream ends it: the turn is given back, the width ended', async () => {
    const { c, turn } = admitted()
    const width = pageReadWidth(1)
    const ends = partsEnd(c, width, manualClock().schedule)
    const body = partsBody(ends)
    body.write('<p>frame</p>', false)
    ends.streaming()
    await body.stream.cancel()
    expect(turn.released).toBe(1)
    expect(body.ended()).toBe(true)
    await expect(width.take(() => Promise.resolve('late'))).rejects.toBeInstanceOf(
      PageReadEndedError
    )
  })

  test('a hold never given back is released at the backstop, once', () => {
    const { c, turn } = admitted()
    const clock = manualClock()
    const ends = partsEnd(c, undefined, clock.schedule)
    ends.streaming()
    clock.timers[0]?.fire()
    expect(turn.released).toBe(1)
    ends.end()
    expect(turn.released).toBe(1)
  })

  test('an answer that never streamed arms no backstop and ends once', () => {
    const { c, turn } = admitted()
    const clock = manualClock()
    const ends = partsEnd(c, undefined, clock.schedule)
    expect(ends.streams()).toBe(false)
    ends.end()
    ends.end()
    ends.streaming()
    expect(turn.released).toBe(1)
    expect(clock.timers).toEqual([])
  })

  test('the backstop comes after every late section’s own deadline', () => {
    expect(TURN_BACKSTOP_MS).toBeGreaterThan(9000)
  })

  test("the backstop follows the page's own wait when a wider guard lets it wait longer", () => {
    // A page whose wait ends 28 s from now (a 30 s guard): its sections may come until 29 s.
    expect(turnBackstopMs(1_028_000, 1_000_000)).toBe(28_000 + 1000 + 5000)
    // A page already past its wait keeps the fixed backstop.
    expect(turnBackstopMs(999_000, 1_000_000)).toBe(TURN_BACKSTOP_MS)
    expect(turnBackstopMs(undefined, 1_000_000)).toBe(TURN_BACKSTOP_MS)
  })
})
