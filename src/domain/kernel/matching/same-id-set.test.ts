/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { sameIdSet } from './same-id-set'

describe('sameIdSet', () => {
  test('two lists naming the same ids in another order are the same set', () => {
    expect(sameIdSet(['1', '2', '3'], ['3', '1', '2'])).toBe(true)
  })

  test('an id read as a number and as its text is one id', () => {
    expect(sameIdSet([1, 2], ['2', '1'])).toBe(true)
  })

  test('an id listed twice counts once', () => {
    expect(sameIdSet(['1', '1', '2'], ['2', '1'])).toBe(true)
  })

  test('two empty lists are the same set', () => {
    expect(sameIdSet([], [])).toBe(true)
  })

  test('a list missing one id is a different set', () => {
    expect(sameIdSet(['1', '2', '3'], ['1', '3'])).toBe(false)
  })

  test('a list with one more id is a different set', () => {
    expect(sameIdSet(['1', '3'], ['1', '2', '3'])).toBe(false)
  })

  test('lists of one size naming different ids are different sets', () => {
    expect(sameIdSet(['1', '2'], ['1', '4'])).toBe(false)
  })

  test('an empty list and a list naming an id are different sets', () => {
    expect(sameIdSet([], ['1'])).toBe(false)
  })
})
