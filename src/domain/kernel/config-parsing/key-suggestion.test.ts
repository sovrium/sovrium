/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { editDistance, suggestKey } from './key-suggestion'

describe('editDistance', () => {
  test('is zero for identical strings', () => {
    expect(editDistance('element', 'element')).toBe(0)
  })

  test('counts a single deletion', () => {
    expect(editDistance('elemnt', 'element')).toBe(1)
  })

  test('counts a single substitution', () => {
    expect(editDistance('elemant', 'element')).toBe(1)
  })

  test('handles an empty operand as the length of the other', () => {
    expect(editDistance('', 'element')).toBe(7)
    expect(editDistance('element', '')).toBe(7)
  })

  test('is symmetric', () => {
    expect(editDistance('tag', 'element')).toBe(editDistance('element', 'tag'))
  })
})

describe('suggestKey', () => {
  const accepted = ['type', 'content', 'element', 'responsive']

  test('offers the accepted key a one-character slip was reaching for', () => {
    expect(suggestKey('elemnt', accepted)).toBe('element')
  })

  test('invents nothing for a short key that is close to nothing accepted', () => {
    // `tag` is 3 away from its nearest neighbour (`type`). A suggester that
    // always produces something would send the author to the wrong property.
    expect(suggestKey('tag', accepted)).toBeUndefined()
  })

  test('is case-insensitive when comparing', () => {
    expect(suggestKey('Element', accepted)).toBe('element')
  })

  test('returns undefined when there are no accepted keys at all', () => {
    expect(suggestKey('elemnt', [])).toBeUndefined()
  })
})
