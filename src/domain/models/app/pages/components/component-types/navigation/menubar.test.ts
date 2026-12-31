/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { MenubarTypeLiteral, menubarFields } from './menubar'

describe('MenubarTypeLiteral', () => {
  test('decodes the literal value "menubar"', () => {
    const result = Schema.decodeSync(MenubarTypeLiteral)('menubar')
    expect(result).toBe('menubar')
  })

  test('rejects invalid values', () => {
    expect(() => Schema.decodeUnknownSync(MenubarTypeLiteral)('other')).toThrow()
  })
})

describe('menubarFields', () => {
  test('decodes responsive and refuses an invalid responsive', () => {
    const decode = Schema.decodeUnknownSync(Schema.Struct(menubarFields))
    expect(decode({ responsive: { md: { props: { className: 'h-96' } } } })).toEqual({
      responsive: { md: { props: { className: 'h-96' } } },
    })
    expect(() => decode({ responsive: { md: 'compact' } })).toThrow('at ["responsive"]["md"]')
  })
})
