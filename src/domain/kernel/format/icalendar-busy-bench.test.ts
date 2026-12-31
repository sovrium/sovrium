/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The wall-clock bench of a busy-times read: each of the five costliest legal
 * feeds read in under one second. Opt-in, skipped by default (`SOVRIUM_BENCH=1
 * bun test <this file>`), because a time measured on a machine running other
 * work is load, not a finding: the gating unit tests (`icalendar-busy.test.ts`)
 * assert what each feed costs by the read's own counters
 * (docs/architecture/testing-strategy/22-wall-clock-assertions.md). Run it on a
 * quiet machine; every feed is read once to warm, then timed once. It also
 * bounds the heap a read of a 1.4 MiB, 20,000-event feed leaves after a
 * collection: at most 64 MB.
 */

import { describe, expect, test } from 'bun:test'
import { readBusyIntervals } from './icalendar-busy'

const BENCH = Boolean(process.env['SOVRIUM_BENCH'])

const calendar = (...components: readonly (readonly string[])[]): string =>
  ['BEGIN:VCALENDAR', 'VERSION:2.0', ...components.flat(), 'END:VCALENDAR', ''].join('\r\n')

const vevent = (...properties: readonly string[]): readonly string[] => [
  'BEGIN:VEVENT',
  ...properties,
  'END:VEVENT',
]

const WINDOW = { from: Date.parse('2026-10-19T22:00:00Z'), to: Date.parse('2027-01-01T00:00:00Z') }

/** A content line of `count` values, kept under the line bound by the caller. */
const listLine = (name: string, values: readonly string[]) => `${name}:${values.join(',')}`

/** `count` lines of a list property, `perLine` values each. */
const listLines = (name: string, count: number, perLine: number, value: (n: number) => string) =>
  Array.from({ length: count }, (_, line) =>
    listLine(
      name,
      Array.from({ length: perLine }, (_, i) => value(line * perLine + i))
    )
  )

const wall2027 = (n: number) => {
  const day = new Date(Date.UTC(2027, 0, 1) + (n % 3000) * 86_400_000)
  return `${day.toISOString().slice(0, 10).replace(/-/g, '')}T${String(9 + (n % 8)).padStart(2, '0')}0000`
}

/** The five costliest legal feeds. */
const WORST_FEEDS: readonly (readonly [string, string])[] = [
  [
    '20,000 floating events',
    calendar(
      ...Array.from({ length: 20_000 }, (_, n) =>
        vevent(`DTSTART:${wall2027(n)}`, 'DURATION:PT30M')
      )
    ),
  ],
  [
    '5 MiB of floating EXDATEs',
    calendar(
      vevent(
        'DTSTART:20261001T090000',
        'DURATION:PT1H',
        'RRULE:FREQ=DAILY',
        ...listLines('EXDATE', 340, 1000, wall2027)
      )
    ),
  ],
  [
    '5 MiB of RDATE periods',
    calendar(
      vevent(
        'DTSTART:20261001T090000Z',
        'DURATION:PT1H',
        'RRULE:FREQ=WEEKLY',
        ...listLines('RDATE;VALUE=PERIOD', 330, 600, (n) => `${wall2027(n)}Z/PT1H`)
      )
    ),
  ],
  [
    'monthly rules with long repeated lists',
    calendar(
      ...Array.from({ length: 2000 }, (_, n) =>
        vevent(
          `DTSTART:20260105T${String(8 + (n % 10)).padStart(2, '0')}0000Z`,
          'DURATION:PT5M',
          `RRULE:FREQ=MONTHLY;BYDAY=${Array.from({ length: 500 }, () => 'MO').join(',')};BYMONTHDAY=${Array.from({ length: 300 }, (_, i) => String((i % 28) + 1)).join(',')}`
        )
      )
    ),
  ],
  [
    'yearly rules on every weekday',
    calendar(
      ...Array.from({ length: 1000 }, (_, n) =>
        vevent(
          `DTSTART:19${String(n % 100).padStart(2, '0')}0101T090000Z`,
          'DURATION:PT5M',
          'RRULE:FREQ=YEARLY;BYDAY=MO,TU,WE,TH,FR,SA,SU;COUNT=50000'
        )
      )
    ),
  ],
]

const readOnce = (body: string) => readBusyIntervals(body, { zone: 'Europe/Paris', window: WINDOW })

describe.skipIf(!BENCH)('busy-times read bench', () => {
  for (const [name, body] of WORST_FEEDS) {
    test(`${name} is read in under one second`, () => {
      readOnce(body)
      const start = performance.now()
      readOnce(body)
      expect(performance.now() - start, name).toBeLessThan(1000)
    })
  }

  test('the 1.4 MiB, 20,000-event feed in local times adds at most 64 MB to the heap', () => {
    const body = calendar(
      ...Array.from({ length: 20_000 }, (_, n) => {
        const day = new Date(Date.UTC(2027, 0, 1) + (n % 300) * 86_400_000)
        const date = day.toISOString().slice(0, 10).replace(/-/g, '')
        const minute = String(n % 50).padStart(2, '0')
        return vevent(
          `DTSTART;TZID=Europe/Paris:${date}T09${minute}00`,
          `DTEND;TZID=Europe/Paris:${date}T10${minute}00`
        )
      })
    )
    expect(body.length).toBeGreaterThan(1_300_000)
    Bun.gc(true)
    const before = process.memoryUsage().heapUsed
    const result = readOnce(body)
    Bun.gc(true)
    const added = process.memoryUsage().heapUsed - before
    expect(result.ok).toBe(true)
    expect(added).toBeLessThan(64 * 1024 * 1024)
  })
})
