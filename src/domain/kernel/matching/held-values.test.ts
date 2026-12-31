/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  comparedValuesOf,
  heldComparisonOf,
  heldValuesMatch,
  heldValuesOf,
  LIST_MEMBER_OPERATOR,
  LIST_MEMBERSHIP_TESTS,
  LIST_NON_MEMBER_OPERATOR,
} from './held-values'

describe('heldComparisonOf', () => {
  test('reads every spelling of the two comparisons, and nothing else', () => {
    expect(['equals', 'eq', 'in'].map(heldComparisonOf)).toEqual(['any', 'any', 'any'])
    expect(['notEquals', 'neq', 'notIn'].map(heldComparisonOf)).toEqual(['none', 'none', 'none'])
    expect(['contains', 'isEmpty', 'toString', undefined].map(heldComparisonOf)).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
    ])
  })
})

describe('comparedValuesOf', () => {
  test('one value, or a list less its missing entries, as text', () => {
    expect(comparedValuesOf('Law')).toEqual(['Law'])
    expect(comparedValuesOf(12)).toEqual(['12'])
    expect(comparedValuesOf(['Law', null, 12])).toEqual(['Law', '12'])
    expect(comparedValuesOf([])).toEqual([])
  })

  test('nothing compares with a missing value or an object', () => {
    expect(comparedValuesOf(null)).toBeUndefined()
    expect(comparedValuesOf(undefined)).toBeUndefined()
    expect(comparedValuesOf({ id: 'a' })).toBeUndefined()
    expect(comparedValuesOf([{ id: 'a' }])).toBeUndefined()
  })
})

describe('heldValuesOf', () => {
  test('reads a list, the JSON text of one, and a lone value', () => {
    expect(heldValuesOf(['Law', 'Tax'])).toEqual(['Law', 'Tax'])
    expect(heldValuesOf('["Law","Tax"]')).toEqual(['Law', 'Tax'])
    expect(heldValuesOf('Law')).toEqual(['Law'])
    expect(heldValuesOf('[draft')).toEqual(['[draft'])
  })

  test('a field never set or emptied holds nothing', () => {
    expect([null, undefined, '', '[]', [], {}].map(heldValuesOf)).toEqual([[], [], [], [], [], []])
  })
})

describe('heldValuesMatch', () => {
  test.each([
    // stored, any of [Law, Tax], none of [Law, Tax]
    [undefined, false, false],
    [[], false, false],
    [['Law'], true, false],
    [['HR'], false, true],
    [['HR', 'Tax'], true, false],
    [['HR', 'IT'], false, true],
  ])('%p: any %p, none %p', (stored, any, none) => {
    expect(heldValuesMatch(stored, 'any', ['Law', 'Tax'])).toBe(any)
    expect(heldValuesMatch(stored, 'none', ['Law', 'Tax'])).toBe(none)
  })

  test('compared with no value: any keeps nothing, none keeps what holds something', () => {
    expect(heldValuesMatch(['HR'], 'any', [])).toBe(false)
    expect(heldValuesMatch(['HR'], 'none', [])).toBe(true)
    expect(heldValuesMatch([], 'none', [])).toBe(false)
  })
})

describe('a list with an entry no comparison can read', () => {
  test('is never said to hold none of the values', () => {
    expect(heldValuesMatch([{ name: 'Law' }, 'HR'], 'none', ['Law'])).toBe(false)
    expect(heldValuesMatch([{ name: 'Law' }, 'HR'], 'any', ['HR'])).toBe(true)
    expect(heldValuesMatch([null, 'HR'], 'none', ['Law'])).toBe(true)
  })
})

describe('LIST_MEMBERSHIP_TESTS', () => {
  const holds = LIST_MEMBERSHIP_TESTS[LIST_MEMBER_OPERATOR]!
  const holdsNone = LIST_MEMBERSHIP_TESTS[LIST_NON_MEMBER_OPERATOR]!

  test('judge the two rewritten operators', () => {
    expect(holds(['Law'], 'Law')).toBe(true)
    expect(holds(['Law'], ['Tax'])).toBe(false)
    expect(holdsNone(['Law'], ['Tax'])).toBe(true)
    expect(holdsNone([], ['Tax'])).toBe(false)
  })

  test('a value nothing compares with keeps nothing', () => {
    expect(holds(['Law'], null)).toBe(false)
    expect(holdsNone(['Law'], null)).toBe(false)
  })
})
