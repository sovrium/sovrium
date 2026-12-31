/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { golden, implementation, value } from './catalogue-implementation'
import { BLANK, bool, list, num, txt } from './formula-value'

describe('golden cases from plain values', () => {
  test('arrays are lists, values pass through', () => {
    expect(value(BLANK)).toEqual(BLANK)
    expect(value([1, 'a', true])).toEqual(list([num(1), txt('a'), bool(true)]))
    expect(value({ kind: 'date', value: '2026-01-31' })).toEqual({
      kind: 'date',
      value: '2026-01-31',
    })
  })

  test('an implementation keeps its name and cases', () => {
    const entry = implementation('TRUE', () => bool(true), [golden([], true)])
    expect(entry.name).toBe('TRUE')
    expect(entry.golden).toEqual([{ args: [], expected: bool(true) }])
  })
})
