/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { formatPath, mergeCandidates, nodeKindFromSegments, toArray } from './decode-findings'

describe('formatPath', () => {
  test('renders indices as brackets and names as dots', () => {
    expect(formatPath(['pages', 0, 'components', 0])).toBe('pages[0].components[0]')
  })

  test('does not prefix the first segment with a dot', () => {
    expect(formatPath(['automations', 0, 'trigger'])).toBe('automations[0].trigger')
  })

  test('renders an empty path as an empty string', () => {
    expect(formatPath([])).toBe('')
  })
})

describe('nodeKindFromSegments', () => {
  test('singularises the collection the node was reached through', () => {
    expect(nodeKindFromSegments(['pages', 0, 'components', 0])).toBe('component')
  })

  test('leaves an already-singular segment alone', () => {
    expect(nodeKindFromSegments(['automations', 0, 'trigger'])).toBe('trigger')
  })

  test('is undefined at the root, where there is no collection to name', () => {
    expect(nodeKindFromSegments([])).toBeUndefined()
  })
})

describe('mergeCandidates', () => {
  test('concatenates findings in order and sums scores', () => {
    const merged = mergeCandidates([
      {
        findings: [
          {
            kind: 'check-failure',
            segments: ['a'],
            message: 'x',
            issue: undefined as never,
            confirmed: undefined,
          },
        ],
        score: 2,
      },
      { findings: [], score: 3 },
    ])
    expect(merged.score).toBe(5)
    expect(merged.findings.map((finding) => finding.segments)).toEqual([['a']])
  })
})

describe('toArray', () => {
  test('wraps a single value and passes an array through', () => {
    expect(toArray(1)).toEqual([1])
    expect(toArray([1, 2])).toEqual([1, 2])
  })
})
