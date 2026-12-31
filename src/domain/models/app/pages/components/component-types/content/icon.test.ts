/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { IconTypeLiteral, iconFields } from './icon'

describe('IconTypeLiteral', () => {
  const decode = Schema.decodeUnknownSync(IconTypeLiteral)

  test('should accept "icon"', () => {
    expect(decode('icon')).toBe('icon')
  })

  test('should reject other values', () => {
    expect(() => decode('image')).toThrow()
  })
})

describe('iconFields', () => {
  test('decodes props, visibility and refuses an invalid visibility', () => {
    const decode = Schema.decodeUnknownSync(Schema.Struct(iconFields))
    expect(
      decode({ props: { name: 'check', size: 16 }, visibility: { when: 'authenticated' } })
    ).toEqual({ props: { name: 'check', size: 16 }, visibility: { when: 'authenticated' } })
    expect(() => decode({ visibility: { when: 'sometimes' } })).toThrow('at ["visibility"]["when"]')
  })

  test('drops text content, which it does not carry', () => {
    expect(Schema.decodeUnknownSync(Schema.Struct(iconFields))({ content: 'Done' })).toEqual({})
  })
})
