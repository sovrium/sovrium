/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { BUSY_READ_BOUNDS } from './icalendar-busy-events'
import { BUSY_CHUNK, beginStages, continueStages, type BusyStageStep } from './icalendar-busy-steps'
import { parseContentLine } from './icalendar-reader'

const component = (...raw: readonly string[]) => ({
  kind: 'VEVENT',
  lines: raw.map((line) => parseContentLine(line)!),
})

const expansion = {
  zone: 'Europe/Paris',
  window: { from: Date.parse('2026-11-01T00:00:00Z'), to: Date.parse('2026-11-30T00:00:00Z') },
  bounds: BUSY_READ_BOUNDS,
}

/** Every step a read takes, its last one the result. */
const stepsOf = (first: BusyStageStep): readonly BusyStageStep[] => {
  const walk = (step: BusyStageStep, seen: readonly BusyStageStep[]): readonly BusyStageStep[] =>
    step.done ? [...seen, step] : walk(continueStages(step.state), [...seen, step])
  return walk(first, [])
}

describe('the stages of a read', () => {
  test('12,000 events are read in chunks of 5,000 values', () => {
    const components = Array.from({ length: 12_000 }, () =>
      component('DTSTART:20261102T080000Z', 'DURATION:PT1M')
    )
    const steps = stepsOf(beginStages(components, expansion, 0))
    const parsing = steps.filter((step) => !step.done && step.state.stage === 'parse')
    expect(BUSY_CHUNK).toBe(5000)
    // The first state, then one per 5,000 values until the last step hands over to the expansion.
    expect(parsing.length).toBe(Math.ceil(12_000 / BUSY_CHUNK))
    const last = steps.at(-1)!
    expect(last.done && last.result).toMatchObject({ ok: true, counts: { values: 12_000 } })
  })

  test('repeating events are expanded about 5,000 candidates a step', () => {
    const components = Array.from({ length: 300 }, () =>
      component('DTSTART:20261001T080000Z', 'DURATION:PT1M', 'RRULE:FREQ=DAILY')
    )
    const steps = stepsOf(beginStages(components, expansion, 0))
    const expanding = steps.filter((step) => !step.done && step.state.stage === 'expand')
    expect(expanding.length).toBeGreaterThan(1)
    const last = steps.at(-1)!
    expect(last.done && last.result.ok).toBe(true)
  })

  test('past 250,000 values nothing more is parsed and the read fails', () => {
    const exdates = Array.from(
      { length: 300 },
      (_, line) =>
        `EXDATE:${Array.from({ length: 1000 }, (_, i) => `2027${String(1 + ((line + i) % 12)).padStart(2, '0')}01T090000`).join(',')}`
    )
    const steps = stepsOf(
      beginStages(
        [component('DTSTART:20261001T080000Z', 'DURATION:PT1M', ...exdates)],
        expansion,
        0
      )
    )
    const last = steps.at(-1)!
    expect(last.done && last.result).toMatchObject({ ok: false, reason: 'too-many-dates' })
    // The event's whole list is charged before any of it is read: nothing was.
    expect(last.done && last.result.counts.values).toBe(0)
  })

  test('one event holding 120,000 RDATE periods is read in 48 steps or more, none of more than 5,000 values', () => {
    const rdates = Array.from(
      { length: 200 },
      (_, line) =>
        `RDATE;VALUE=PERIOD:${Array.from({ length: 600 }, (_, i) => {
          const day = new Date(Date.UTC(2027, 0, 1) + ((line * 600 + i) % 3000) * 86_400_000)
          return `${day.toISOString().slice(0, 10).replace(/-/g, '')}T090000Z/PT1H`
        }).join(',')}`
    )
    const steps = stepsOf(
      beginStages([component('DTSTART:20261001T080000Z', 'DURATION:PT1M', ...rdates)], expansion, 0)
    )
    // The injected counter: the values each parse step read, from one state to the next.
    const valuesAt = steps.map((step) =>
      step.done ? step.result.counts.values : step.state.values
    )
    const perStep = valuesAt.slice(1).map((values, i) => values - valuesAt[i]!)
    expect(perStep.length).toBeGreaterThanOrEqual(48)
    expect(Math.max(...perStep)).toBeLessThanOrEqual(5000)
    const last = steps.at(-1)!
    expect(last.done && last.result).toMatchObject({ ok: true, counts: { values: 240_001 } })
  })
})
