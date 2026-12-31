/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { TimelineTypeLiteral, TimelineZoomSchema, timelineFields } from './fields'

describe('TimelineTypeLiteral', () => {
  test('should decode `timeline` and refuse the folded-away `data-timeline`', () => {
    // GIVEN: the record binding, not a second type name, is what turns the
    // structural list into a Gantt
    // WHEN / THEN: only `timeline` decodes, `data-timeline` does not
    expect(Schema.decodeSync(TimelineTypeLiteral)('timeline')).toBe('timeline')
    expect(() => Schema.decodeUnknownSync(TimelineTypeLiteral)('data-timeline')).toThrow()
  })
})

describe('TimelineZoomSchema', () => {
  test('should admit exactly the five declared granularities', () => {
    // GIVEN: the time-axis granularity, read only when `dataSource` is present
    // WHEN / THEN: the closed set decodes and nothing else does
    for (const zoom of ['day', 'week', 'month', 'quarter', 'year'] as const) {
      expect(Schema.decodeSync(TimelineZoomSchema)(zoom)).toBe(zoom)
    }
    expect(() => Schema.decodeUnknownSync(TimelineZoomSchema)('hour')).toThrow()
  })
})

describe('timelineFields', () => {
  test('should carry the record binding that chooses the Gantt renderer', () => {
    // GIVEN: `timelineFields` composes only shared field modules — the one
    // that decides the component's shape is `dataBoundFields`
    // WHEN / THEN: its binding key survives the spread
    expect(Object.keys(timelineFields)).toContain('dataSource')
  })
})
