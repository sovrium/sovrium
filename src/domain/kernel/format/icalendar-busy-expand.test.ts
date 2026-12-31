/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { BUSY_READ_BOUNDS, clocksFor, readBusyEvent } from './icalendar-busy-events'
import { clipped, mergedIntervals, replacedOf, seriesIntervals } from './icalendar-busy-expand'
import { parseContentLine } from './icalendar-reader'

const event = (...raw: readonly string[]) =>
  readBusyEvent(
    raw.map((line) => parseContentLine(line)!),
    'Europe/Paris'
  )!

const window = { from: Date.parse('2026-11-01T00:00:00Z'), to: Date.parse('2026-11-08T00:00:00Z') }

const contextOf = (events: readonly ReturnType<typeof event>[]) => ({
  clocks: clocksFor(['Europe/Paris', 'UTC']),
  zone: 'Europe/Paris',
  expansion: { zone: 'Europe/Paris', window, bounds: BUSY_READ_BOUNDS },
  replaced: replacedOf(events),
})

const startsOf = (intervals: readonly { readonly start: number }[]) =>
  intervals.map((interval) => new Date(interval.start).toISOString())

describe('seriesIntervals', () => {
  test('a moved occurrence blocks its new time only; a cancelled one frees its time', () => {
    const series = event(
      'UID:s',
      'DTSTART:20261102T080000Z',
      'DURATION:PT1H',
      'RRULE:FREQ=DAILY;COUNT=3'
    )
    const moved = event(
      'UID:s',
      'RECURRENCE-ID:20261103T080000Z',
      'DTSTART:20261103T140000Z',
      'DURATION:PT1H'
    )
    const cancelled = event(
      'UID:s',
      'RECURRENCE-ID:20261104T080000Z',
      'DTSTART:20261104T080000Z',
      'DURATION:PT1H',
      'STATUS:CANCELLED'
    )
    const read = seriesIntervals(series, contextOf([series, moved, cancelled]), 200_000)
    expect(startsOf(read.intervals)).toEqual(['2026-11-02T08:00:00.000Z'])
  })

  test('a changed occurrence without a UID removes nothing', () => {
    const series = event('DTSTART:20261102T080000Z', 'DURATION:PT1H', 'RRULE:FREQ=DAILY;COUNT=2')
    const alone = event(
      'RECURRENCE-ID:20261103T080000Z',
      'DTSTART:20261103T140000Z',
      'DURATION:PT1H'
    )
    expect(replacedOf([series, alone]).size).toBe(0)
    const read = seriesIntervals(series, contextOf([series, alone]), 200_000)
    expect(startsOf(read.intervals)).toEqual([
      '2026-11-02T08:00:00.000Z',
      '2026-11-03T08:00:00.000Z',
    ])
  })

  test('a series past its own 20,000 candidates is read once; past the feed’s budget it fails', () => {
    const long = event('DTSTART:19000101T080000Z', 'DURATION:PT1H', 'RRULE:FREQ=DAILY;COUNT=100000')
    expect(seriesIntervals(long, contextOf([long]), 200_000)).toMatchObject({
      unread: true,
      failed: false,
    })
    expect(seriesIntervals(long, contextOf([long]), 500)).toMatchObject({ failed: true })
  })
})

describe('clipped', () => {
  test('each interval is cut to the window, and one outside it is left out', () => {
    expect(
      clipped(
        [
          { start: window.from - 10, end: window.from + 10 },
          { start: window.to + 1, end: window.to + 2 },
        ],
        window
      )
    ).toEqual([{ start: window.from, end: window.from + 10 }])
  })
})

describe('mergedIntervals', () => {
  test('intervals that overlap or touch are one; apart ones stay apart', () => {
    expect(
      mergedIntervals([
        { start: 30, end: 40 },
        { start: 0, end: 10 },
        { start: 10, end: 20 },
        { start: 5, end: 8 },
        { start: 50, end: 50 },
      ])
    ).toEqual([
      { start: 0, end: 20 },
      { start: 30, end: 40 },
    ])
  })
})
