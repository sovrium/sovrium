/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { BadgeTypeLiteral, badgeFields } from './badge'

describe('badge', () => {
  test('BadgeTypeLiteral decodes "badge"', () => {
    const decode = Schema.decodeUnknownSync(BadgeTypeLiteral)
    expect(decode('badge')).toBe('badge')
  })

  test('BadgeTypeLiteral rejects invalid value', () => {
    const decode = Schema.decodeUnknownSync(BadgeTypeLiteral)
    expect(() => decode('invalid')).toThrow()
  })

  test('decodes badgeVariant, content and refuses an invalid badgeVariant', () => {
    const decode = Schema.decodeUnknownSync(Schema.Struct(badgeFields))
    expect(decode({ badgeVariant: 'outline', content: 'Beta' })).toEqual({
      badgeVariant: 'outline',
      content: 'Beta',
    })
    expect(() => decode({ badgeVariant: 'primary' })).toThrow('at ["badgeVariant"]')
  })

  test('badgeFields contains expected keys', () => {
    expect('badgeVariant' in badgeFields).toBe(true)
    expect('content' in badgeFields).toBe(true)
    expect('props' in badgeFields).toBe(true)
  })

  test('badgeFields exposes merged status-indicator fields', () => {
    expect('variant' in badgeFields).toBe(true)
    expect('status' in badgeFields).toBe(true)
    expect('statusColor' in badgeFields).toBe(true)
    expect('pulse' in badgeFields).toBe(true)
  })
})
