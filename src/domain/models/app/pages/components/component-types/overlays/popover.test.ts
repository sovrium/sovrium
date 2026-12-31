/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { PopoverTypeLiteral, popoverFields } from './popover'

describe('PopoverTypeLiteral', () => {
  test('decodes the literal value "popover"', () => {
    const result = Schema.decodeSync(PopoverTypeLiteral)('popover')
    expect(result).toBe('popover')
  })

  test('rejects invalid values', () => {
    expect(() => Schema.decodeUnknownSync(PopoverTypeLiteral)('other')).toThrow()
  })
})

describe('popoverFields', () => {
  test('decodes floatingSide, floatingAlign, content and refuses an invalid floatingSide', () => {
    const decode = Schema.decodeUnknownSync(Schema.Struct(popoverFields))
    expect(decode({ floatingSide: 'bottom', floatingAlign: 'end', content: 'Filters' })).toEqual({
      floatingSide: 'bottom',
      floatingAlign: 'end',
      content: 'Filters',
    })
    expect(() => decode({ floatingSide: 'above' })).toThrow('at ["floatingSide"]')
  })
})
