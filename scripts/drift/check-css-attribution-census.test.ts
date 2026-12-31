/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Unit tests for the CSS Attribution Census.
 *
 * POSTURE: a report-only check can never announce its own breakage through a
 * red build, so the sanity throws are the only guard on the numbers it prints
 * — and a throw nobody has seen fire is not known to work. Each one is driven
 * on a fixture here, then the live run is proved to pass them and to print a
 * line a reader can take every figure off.
 */

import { describe, expect, test } from 'bun:test'
import { REAL_TREE_TEST_TIMEOUT_MS } from '../lib/real-tree-test-budget'
import {
  assertCensusSane,
  formatCensus,
  MEASURED_TEMPLATES,
  runCssAttributionCensus,
  TEXT_ONLY_TYPES,
  type Census,
} from './check-css-attribution-census'

const sane: Census = {
  builtin: 3000,
  core: 1500,
  consoleOnly: 600,
  groups: 80,
  sizes: [
    { label: 'full', types: [], candidates: 3000, bytes: 300_000 },
    { label: 'CORE', types: [], candidates: 1500, bytes: 150_000 },
    { label: 'text-only', types: ['h1'], candidates: 1700, bytes: 170_000 },
    { label: 'airtable', types: ['table'], candidates: 2200, bytes: 220_000 },
  ],
}

describe('assertCensusSane fires on a fixture', () => {
  test('passes a coherent census', () => {
    expect(() => assertCensusSane(sane)).not.toThrow()
  })

  test('too few groups: a stale or broken generation', () => {
    expect(() => assertCensusSane({ ...sane, groups: 3 })).toThrow(/under the generator's floor/)
  })

  test('an empty or total CORE', () => {
    expect(() => assertCensusSane({ ...sane, core: 0 })).toThrow(/empty or total/)
    expect(() => assertCensusSane({ ...sane, core: 3000 })).toThrow(/empty or total/)
  })

  test('an app shape whose config declared no known type', () => {
    const sizes = sane.sizes.map((s) => (s.label === 'airtable' ? { ...s, types: [] } : s))
    expect(() => assertCensusSane({ ...sane, sizes })).toThrow(/declares no component type/)
  })

  test('a shape larger than the full set', () => {
    const sizes = sane.sizes.map((s) => (s.label === 'airtable' ? { ...s, bytes: 300_001 } : s))
    expect(() => assertCensusSane({ ...sane, sizes })).toThrow(/more than the full set/)
  })

  test('a shape smaller than CORE', () => {
    const sizes = sane.sizes.map((s) => (s.label === 'text-only' ? { ...s, bytes: 1 } : s))
    expect(() => assertCensusSane({ ...sane, sizes })).toThrow(/less than CORE/)
  })
})

describe('formatCensus', () => {
  test('prints every figure with its saving against the full set', () => {
    const line = formatCensus(sane)
    expect(line).toContain('CORE 1,500 of 3,000 kept candidates (50%)')
    expect(line).toContain('600 console-only')
    expect(line).toContain('80 type groups')
    expect(line).toContain('full 300,000 B')
    expect(line).toContain('CORE 150,000 B (−50%)')
    expect(line).toContain('airtable 220,000 B (−27%)')
  })
})

describe('live run', () => {
  test(
    'passes its own sanity checks, reports ok, and names each measured shape',
    async () => {
      const outcome = await runCssAttributionCensus()
      expect(outcome.ok).toBe(true)
      for (const label of ['full', 'CORE', 'text-only', ...MEASURED_TEMPLATES]) {
        expect(outcome.report).toContain(label)
      }
      expect(TEXT_ONLY_TYPES).toEqual(['h1', 'text', 'container'])
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )
})
