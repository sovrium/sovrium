/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { decodeOrThrow, decodeSafe } from '@/domain/kernel/config-parsing/decode'
import {
  ecoIndexGradeSchema,
  ecoIndexHeaderPanelSchema,
  pageCachePanelSchema,
  runtimeFootprintPanelSchema,
} from './overview'

/** A zeroed histogram — the shape a freshly booted instance reports. */
const emptyHistogram = { A: 0, B: 0, C: 0, D: 0, E: 0, F: 0, G: 0 }

describe('ecoIndexGradeSchema', () => {
  test('accepts all 7 EcoIndex grades A-G', () => {
    for (const g of ['A', 'B', 'C', 'D', 'E', 'F', 'G'] as const) {
      expect(decodeOrThrow(ecoIndexGradeSchema)(g)).toBe(g)
    }
  })
})

describe('ecoIndexHeaderPanelSchema', () => {
  test('parses a well-formed panel', () => {
    const valid = {
      enabled: true,
      currentGrade: 'A' as const,
      graded: 42,
      since: '2026-05-24T12:00:00.000Z',
      histogram: { ...emptyHistogram, A: 40, C: 2 },
      meanBytes: 18_204,
    }
    expect(decodeOrThrow(ecoIndexHeaderPanelSchema)(valid)).toEqual(valid)
  })

  test('accepts the un-graded panel: null grade, null mean, zero count', () => {
    // The whole point of making these two fields nullable. A boot-time panel
    // must be expressible WITHOUT inventing a grade — a schema forcing a letter
    // here would make the route ship `'A'` alongside `graded: 0`.
    const untouched = {
      enabled: true,

      currentGrade: null,
      graded: 0,
      since: '2026-05-24T12:00:00.000Z',
      histogram: emptyHistogram,

      meanBytes: null,
    }
    expect(decodeOrThrow(ecoIndexHeaderPanelSchema)(untouched)).toEqual(untouched)
  })

  test('rejects negative graded counts', () => {
    expect(
      decodeSafe(ecoIndexHeaderPanelSchema)({
        enabled: true,
        currentGrade: 'A',
        graded: -1,
        since: '2026-05-24T12:00:00.000Z',
        histogram: emptyHistogram,
        meanBytes: 100,
      }).success
    ).toBe(false)
  })

  test('rejects non-ISO since timestamps', () => {
    expect(
      decodeSafe(ecoIndexHeaderPanelSchema)({
        enabled: true,
        currentGrade: 'A',
        graded: 0,
        since: 'yesterday',
        histogram: emptyHistogram,
        meanBytes: 0,
      }).success
    ).toBe(false)
  })

  test('rejects a histogram bucket keyed by something that is not a grade', () => {
    expect(
      decodeSafe(ecoIndexHeaderPanelSchema)({
        enabled: true,
        currentGrade: 'A',
        graded: 1,
        since: '2026-05-24T12:00:00.000Z',
        histogram: { ...emptyHistogram, H: 1 },
        meanBytes: 100,
      }).success
    ).toBe(false)
  })
})

describe('pageCachePanelSchema', () => {
  const valid = {
    enabled: true,
    hits: 18,
    misses: 6,
    bypasses: 91,
    hitRate: 0.75,
    entries: 6,
    bytes: 240_112,
    budgetBytes: 67_108_864,
    evictions: 0,
    refusals: 0,
    since: '2026-05-24T12:00:00.000Z',
  }

  test('parses a well-formed panel', () => {
    expect(decodeOrThrow(pageCachePanelSchema)(valid)).toEqual(valid)
  })

  test('accepts a null hit rate — no cacheable render has happened yet', () => {
    // An instance serving only dynamic pages has NO hit rate. Reporting `0`
    // there would describe a cache that keeps failing, when in truth it was
    // never consulted.
    const result = decodeSafe(pageCachePanelSchema)({
      ...valid,
      hits: 0,
      misses: 0,

      hitRate: null,
    })
    expect(result.success).toBe(true)
  })

  test('rejects a hit rate outside 0..1', () => {
    expect(decodeSafe(pageCachePanelSchema)({ ...valid, hitRate: 1.5 }).success).toBe(false)
    expect(decodeSafe(pageCachePanelSchema)({ ...valid, hitRate: -0.1 }).success).toBe(false)
  })

  test('rejects fractional byte counts', () => {
    expect(decodeSafe(pageCachePanelSchema)({ ...valid, bytes: 1.5 }).success).toBe(false)
  })
})

describe('runtimeFootprintPanelSchema', () => {
  test('parses fractional CPU and uptime seconds alongside integer RSS', () => {
    const valid = { cpuSeconds: 12.482, rssBytes: 91_226_112, uptimeSeconds: 3601.004 }
    expect(decodeOrThrow(runtimeFootprintPanelSchema)(valid)).toEqual(valid)
  })

  test('rejects negative CPU seconds', () => {
    expect(
      decodeSafe(runtimeFootprintPanelSchema)({
        cpuSeconds: -1,
        rssBytes: 1,
        uptimeSeconds: 1,
      }).success
    ).toBe(false)
  })
})

describe('ecoIndexHeaderPanelSchema.histogram — enum-keyed record contract', () => {
  const base = {
    enabled: true,
    currentGrade: 'B',
    graded: 10,
    since: '2026-09-03T00:00:00Z',
    meanBytes: 1000,
  } as Record<string, unknown>

  test('an object missing a grade key decodes', () => {
    // An instance reports only the buckets that occurred. Effect's `Record`
    // over the grade literals would make every grade REQUIRED, which is why
    // `enumKeyedRecord` exists. This is the assertion that pins it.
    expect(
      decodeSafe(ecoIndexHeaderPanelSchema)({ ...base, histogram: { A: 3, C: 1 } }).success
    ).toBe(true)
  })

  test('an empty histogram decodes', () => {
    expect(decodeSafe(ecoIndexHeaderPanelSchema)({ ...base, histogram: {} }).success).toBe(true)
  })

  test('every grade present decodes', () => {
    const all = Object.fromEntries(['A', 'B', 'C', 'D', 'E', 'F', 'G'].map((grade) => [grade, 1]))

    expect(decodeSafe(ecoIndexHeaderPanelSchema)({ ...base, histogram: all }).success).toBe(true)
  })

  test('a non-integer count is still rejected', () => {
    expect(decodeSafe(ecoIndexHeaderPanelSchema)({ ...base, histogram: { A: 1.5 } }).success).toBe(
      false
    )
  })
})
