/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  DEFAULT_TIMELINE_ZOOM,
  buildTimelineItems,
  buildTimelineLanes,
  computeTimelineTicks,
} from './timeline-compute'
import { extentOf } from './timeline-zone'

describe('computeTimelineTicks', () => {
  const bounds = { min: 0, max: 86_400_000 }

  test('rules the axis more finely the closer the zoom', () => {
    const counts = (['day', 'week', 'month', 'quarter', 'year'] as const).map(
      (zoom) => computeTimelineTicks(bounds, zoom).length
    )
    // Strictly descending: every zoom draws a distinguishable axis, which is
    // what makes a declared zoom observable rather than merely accepted.
    expect(counts).toEqual([...counts].sort((a, b) => b - a))
    expect(new Set(counts).size).toBe(counts.length)
  })

  test('spans the whole window, ends inclusive, evenly spaced', () => {
    const ticks = computeTimelineTicks(bounds, 'quarter')
    expect(ticks[0]).toBe(bounds.min)
    expect(ticks[ticks.length - 1]).toBe(bounds.max)

    const gaps = ticks.slice(1).map((tick, index) => tick - (ticks[index] ?? 0))
    expect(new Set(gaps).size).toBe(1)
  })

  test('never degenerates below the two ends of the window', () => {
    const coarsest = computeTimelineTicks(bounds, 'year')
    expect(coarsest.length).toBeGreaterThanOrEqual(2)
  })

  test('takes the schema default when no zoom is declared', () => {
    expect(computeTimelineTicks(bounds)).toEqual(
      computeTimelineTicks(bounds, DEFAULT_TIMELINE_ZOOM)
    )
  })
})

describe('buildTimelineLanes', () => {
  test('heads a lane with its group label, keyed by the stored value', () => {
    const items = buildTimelineItems(
      [
        { id: 1, start: '2026-04-01', project: 1, _display: { project: 'Harbor website' } },
        { id: 2, start: '2026-04-06', project: 2, _display: { project: 'Northwind rollout' } },
      ],
      { startField: 'start', groupBy: 'project' }
    )
    expect(buildTimelineLanes(items, 'project').map(({ key, label }) => ({ key, label }))).toEqual([
      { key: '1', label: 'Harbor website' },
      { key: '2', label: 'Northwind rollout' },
    ])
  })
})

describe('extentOf', () => {
  test('folds 200,000 values without spreading them into one call', () => {
    const values = Array.from({ length: 200_000 }, (_, index) => index - 100_000)
    expect(extentOf(values)).toEqual({ min: -100_000, max: 99_999 })
  })

  test('is empty for no value', () => {
    expect(extentOf([])).toEqual({ min: Number.POSITIVE_INFINITY, max: Number.NEGATIVE_INFINITY })
  })
})
