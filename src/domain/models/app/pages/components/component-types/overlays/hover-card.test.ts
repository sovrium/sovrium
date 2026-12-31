/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { HoverCardTypeLiteral, hoverCardFields } from './hover-card'

describe('HoverCardTypeLiteral', () => {
  test('decodes the literal value "hover-card"', () => {
    const result = Schema.decodeSync(HoverCardTypeLiteral)('hover-card')
    expect(result).toBe('hover-card')
  })

  test('rejects invalid values', () => {
    expect(() => Schema.decodeUnknownSync(HoverCardTypeLiteral)('other')).toThrow()
  })
})

describe('hoverCardFields', () => {
  test('decodes openDelay, floatingSide, floatingAlign and refuses an invalid floatingAlign', () => {
    const decode = Schema.decodeUnknownSync(Schema.Struct(hoverCardFields))
    expect(decode({ openDelay: 300, floatingSide: 'top', floatingAlign: 'start' })).toEqual({
      openDelay: 300,
      floatingSide: 'top',
      floatingAlign: 'start',
    })
    expect(() => decode({ floatingAlign: 'middle' })).toThrow('at ["floatingAlign"]')
  })

  test('drops a visibility gate, which it does not carry', () => {
    expect(
      Schema.decodeUnknownSync(Schema.Struct(hoverCardFields))({
        visibility: { when: 'authenticated' },
      })
    ).toEqual({})
  })
})
