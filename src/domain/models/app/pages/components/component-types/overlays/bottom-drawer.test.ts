/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import {
  BottomDrawerTypeLiteral,
  DrawerSnapPointsSchema,
  bottomDrawerFields,
} from './bottom-drawer'

describe('drawer (the bottom drawer)', () => {
  const decode = Schema.decodeUnknownSync(Schema.Struct(bottomDrawerFields))
  const snaps = Schema.decodeUnknownSync(DrawerSnapPointsSchema)

  test('the literal is drawer', () => {
    expect(Schema.decodeSync(BottomDrawerTypeLiteral)('drawer')).toBe('drawer')
  })

  test('every key is optional', () => {
    expect(decode({})).toEqual({})
    expect(
      decode({ title: 'Filters', side: 'top', modal: false, swipeToDismiss: false }).side
    ).toBe('top')
  })

  test('snap points are ascending fractions of the screen', () => {
    expect(snaps([0.4, 1])).toEqual([0.4, 1])
    expect(() => snaps([1, 0.4])).toThrow()
    expect(() => snaps([40, 100])).toThrow()
    expect(() => snaps([])).toThrow()
    expect(() => snaps([0])).toThrow()
  })

  test('a side edge is not a drawer side', () => {
    expect(() => decode({ side: 'left' })).toThrow()
  })
})
