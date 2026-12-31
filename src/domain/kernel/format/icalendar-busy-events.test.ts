/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { blocksTime, clockOf, freeBusyPeriods, readBusyEvent } from './icalendar-busy-events'
import { parseContentLine, type ContentLine } from './icalendar-reader'

const lines = (...raw: readonly string[]): readonly ContentLine[] =>
  raw.map((line) => parseContentLine(line)!)

describe('blocksTime', () => {
  test('cancelled, transparent and Outlook free do not block; tentative and away do', () => {
    expect(blocksTime(lines('STATUS:CANCELLED'))).toBe(false)
    expect(blocksTime(lines('TRANSP:TRANSPARENT'))).toBe(false)
    expect(blocksTime(lines('X-MICROSOFT-CDO-BUSYSTATUS:FREE'))).toBe(false)
    expect(blocksTime(lines('STATUS:TENTATIVE'))).toBe(true)
    expect(blocksTime(lines('X-MICROSOFT-CDO-BUSYSTATUS:OOF'))).toBe(true)
    expect(blocksTime(lines('X-MICROSOFT-CDO-BUSYSTATUS:WORKINGELSEWHERE'))).toBe(true)
    expect(blocksTime([])).toBe(true)
  })
})

describe('clockOf', () => {
  test('a wall time and its instant, either side of the October change in Paris', () => {
    const paris = clockOf('Europe/Paris')
    expect(paris.toEpoch(Date.parse('2026-10-23T09:00:00Z'))).toBe(
      Date.parse('2026-10-23T07:00:00Z')
    )
    expect(paris.toEpoch(Date.parse('2026-10-30T09:00:00Z'))).toBe(
      Date.parse('2026-10-30T08:00:00Z')
    )
    expect(paris.toWall(Date.parse('2026-10-30T08:00:00Z'))).toBe(
      Date.parse('2026-10-30T09:00:00Z')
    )
  })

  test('a wall time the clocks skip is read one gap later', () => {
    expect(clockOf('Europe/Paris').toEpoch(Date.parse('2026-03-29T02:30:00Z'))).toBe(
      Date.parse('2026-03-29T01:30:00Z')
    )
  })
})

describe('readBusyEvent', () => {
  test('an all-day event without an end lasts one day', () => {
    expect(readBusyEvent(lines('DTSTART;VALUE=DATE:20261029'), 'Europe/Paris')?.end).toEqual({
      kind: 'date',
      date: '2026-10-30',
    })
  })

  test('an unreadable start or end leaves the event out', () => {
    expect(readBusyEvent(lines('DTSTART:soon'), 'UTC')).toBeUndefined()
    expect(readBusyEvent(lines('DTSTART:20261029T080000Z', 'DTEND:later'), 'UTC')).toBeUndefined()
    expect(readBusyEvent(lines('DTSTART:20261029T080000Z', 'DURATION:P'), 'UTC')).toBeUndefined()
  })
})

describe('freeBusyPeriods', () => {
  test('a period by its end and by its length; a free one left out', () => {
    expect(
      freeBusyPeriods(
        lines(
          'FREEBUSY:20261027T133000Z/20261027T140000Z,20261027T150000Z/PT1H',
          'FREEBUSY;FBTYPE=FREE:20261027T160000Z/PT30M'
        ),
        'UTC'
      ).map((period) => [period.start, period.end])
    ).toEqual([
      [
        { kind: 'date-time', epochMs: Date.parse('2026-10-27T13:30:00Z'), timeZone: 'UTC' },
        { kind: 'date-time', epochMs: Date.parse('2026-10-27T14:00:00Z'), timeZone: 'UTC' },
      ],
      [
        { kind: 'date-time', epochMs: Date.parse('2026-10-27T15:00:00Z'), timeZone: 'UTC' },
        { kind: 'date-time', epochMs: Date.parse('2026-10-27T16:00:00Z'), timeZone: 'UTC' },
      ],
    ])
  })
})
