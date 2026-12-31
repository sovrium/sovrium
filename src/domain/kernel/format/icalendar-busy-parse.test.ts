/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Chunk } from 'effect'
import { BUSY_READ_BOUNDS } from './icalendar-busy-events'
import { beginParse, PARSE_CHUNK, stepParse } from './icalendar-busy-parse'
import { parseContentLine } from './icalendar-reader'
import { zoneReading } from './icalendar-zones'

const component = (kind: string, ...raw: readonly string[]) => ({
  kind,
  lines: raw.map((line) => parseContentLine(line)!),
})

const expansion = {
  zone: 'Europe/Paris',
  window: { from: Date.parse('2026-11-01T00:00:00Z'), to: Date.parse('2026-11-30T00:00:00Z') },
  bounds: BUSY_READ_BOUNDS,
}

describe('stepParse', () => {
  test('an event and a free/busy component are read with their lists, free periods left out', () => {
    const state = beginParse(
      [
        component(
          'VEVENT',
          'DTSTART:20261102T080000Z',
          'DURATION:PT1H',
          'RRULE:FREQ=DAILY',
          'EXDATE:20261103T080000Z',
          'RDATE:20261110T080000Z/PT2H'
        ),
        component(
          'VFREEBUSY',
          'FREEBUSY:20261104T080000Z/PT1H',
          'FREEBUSY;FBTYPE=FREE:20261105T080000Z/PT1H'
        ),
        component('VEVENT', 'DTSTART:soon'),
      ],
      expansion,
      { skipped: 0, zones: zoneReading() }
    )
    const step = stepParse(state)
    expect(step.kind).toBe('parsed')
    if (step.kind !== 'parsed') return
    const [event] = Chunk.toReadonlyArray(step.state.events)
    expect(event?.exdates).toHaveLength(1)
    expect(event?.rdates).toHaveLength(1)
    expect(Chunk.toReadonlyArray(step.state.periods)).toHaveLength(1)
    expect(step.state.malformed).toBe(1)
    // DTSTART 1 + EXDATE 1 + RDATE period 2, the FREEBUSY period 2, the unreadable DTSTART 1.
    expect(step.state.values).toBe(7)
  })

  test('a step reads at most 5,000 values', () => {
    const exdates = Array.from(
      { length: 12 },
      () => `EXDATE:${Array.from({ length: 1000 }, () => '20270101T090000Z').join(',')}`
    )
    const first = stepParse(
      beginParse([component('VEVENT', 'DTSTART:20261102T080000Z', ...exdates)], expansion, {
        skipped: 0,
        zones: zoneReading(),
      })
    )
    expect(PARSE_CHUNK).toBe(5000)
    expect(first.kind === 'parsing' && first.state.values).toBe(5000)
  })
})
