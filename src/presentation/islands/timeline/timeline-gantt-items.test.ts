/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { buildTimelineItems, type TimelineConfig } from './timeline-compute'
import { ganttItemPart } from './timeline-gantt-items'

const base: TimelineConfig = { startField: 'start', endField: 'end', timeZone: 'UTC' }

describe('ganttItemPart', () => {
  test('places a one-day record as a milestone on its end date when milestones are on', () => {
    const [item] = buildTimelineItems(
      [{ id: 1, start: '2026-01-05T09:00:00Z', end: '2026-01-05T17:00:00Z' }],
      { ...base, milestones: true },
      ganttItemPart
    )
    expect(item?.kind).toBe('milestone')
    expect(item?.start).toBe(item?.end)
  })

  test('places an end-only record as a milestone, and drops it without the extras', () => {
    const records = [{ id: 1, end: '2026-01-07' }]
    expect(buildTimelineItems(records, { ...base, milestones: true }, ganttItemPart)).toHaveLength(
      1
    )
    expect(buildTimelineItems(records, { ...base, milestones: true })).toHaveLength(0)
  })

  test('keeps a span a bar, and a one-day record a bar when milestones are off', () => {
    const records = [{ id: 1, start: '2026-01-05', end: '2026-01-08' }]
    expect(buildTimelineItems(records, base, ganttItemPart)[0]?.kind).toBe('bar')
    const oneDay = [{ id: 2, start: '2026-01-05T09:00:00Z', end: '2026-01-05T10:00:00Z' }]
    expect(buildTimelineItems(oneDay, base, ganttItemPart)[0]?.kind).toBe('bar')
  })

  test('reads the summary number and capacity, a numeric text counting, anything else not', () => {
    const [item] = buildTimelineItems(
      [{ id: 1, start: '2026-01-05', hours: '7.5', capacity: [8] }],
      { ...base, summaryField: 'hours', capacityField: 'capacity' },
      ganttItemPart
    )
    expect(item?.measure).toBe(7.5)
    expect(item?.capacity).toBeUndefined()
  })

  test("reads a one-day record in the timeline's zone", () => {
    // 22:00 to 23:30 UTC on 1 March: one day in UTC, two in Paris (23:00 to 00:30).
    const records = [{ id: 1, start: '2026-03-01T22:00:00Z', end: '2026-03-01T23:30:00Z' }]
    const kindIn = (timeZone: string) =>
      buildTimelineItems(records, { ...base, milestones: true, timeZone }, ganttItemPart)[0]?.kind
    expect(kindIn('UTC')).toBe('milestone')
    expect(kindIn('Europe/Paris')).toBe('bar')
  })
})
