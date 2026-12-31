/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  fillTemplateSlot,
  namedSlotOf,
  placementChildrenOf,
  placementSlotsOf,
} from './template-slot-service'

describe('namedSlotOf', () => {
  test('names a named slot, and nothing else', () => {
    expect(namedSlotOf('$slots.trail')).toBe('trail')
    expect(namedSlotOf('$children')).toBeUndefined()
    expect(namedSlotOf(['$slots.trail'])).toBeUndefined()
  })
})

describe('what a placement passes', () => {
  test('its lists, and nothing for anything else', () => {
    expect(placementChildrenOf({ $ref: 'a', children: ['x'] })).toEqual(['x'])
    expect(placementChildrenOf({ $ref: 'a', children: '$children' })).toEqual([])
    expect(placementChildrenOf(null)).toEqual([])
    expect(placementSlotsOf({ $ref: 'a', slots: { trail: ['x'], other: 'y' } })).toEqual({
      trail: ['x'],
    })
    expect(placementSlotsOf({ $ref: 'a' })).toEqual({})
    expect(placementSlotsOf('a')).toEqual({})
  })
})

describe('fillTemplateSlot', () => {
  test('fills each marker at any depth, and draws a slot left out empty', () => {
    const template = {
      children: [
        { children: '$children' },
        { children: [{ children: '$slots.trail' }] },
        { children: '$slots.aside' },
      ],
    }
    expect(fillTemplateSlot<unknown>(template, ['a'], { trail: ['b'] })).toEqual({
      children: [{ children: ['a'] }, { children: [{ children: ['b'] }] }, { children: [] }],
    })
  })

  test('returns a tree with no marker by reference', () => {
    const plain = { children: [{ content: 'x' }] }
    expect(fillTemplateSlot(plain, ['a'])).toBe(plain)
  })
})
