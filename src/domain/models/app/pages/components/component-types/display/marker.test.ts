/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { MarkerTypeLiteral, MarkerVariantSchema, markerFields } from './marker'

describe('marker', () => {
  const decode = Schema.decodeUnknownSync(Schema.Struct(markerFields))

  test('the literal is marker', () => {
    expect(Schema.decodeSync(MarkerTypeLiteral)('marker')).toBe('marker')
  })

  test('content is required and non-empty', () => {
    expect(() => decode({})).toThrow()
    expect(() => decode({ content: '' })).toThrow()
    expect(decode({ content: 'Yesterday' }).content).toBe('Yesterday')
  })

  test('variant takes shadcn’s three values and nothing else', () => {
    const variant = Schema.decodeUnknownSync(MarkerVariantSchema)
    expect(['default', 'border', 'separator'].map((v) => variant(v))).toEqual([
      'default',
      'border',
      'separator',
    ])
    expect(() => variant('dashed')).toThrow()
  })

  test('icon, live and href are optional', () => {
    expect(decode({ content: 'Opened', icon: 'clock', live: true, href: '/tickets/1' })).toEqual({
      content: 'Opened',
      icon: 'clock',
      live: true,
      href: '/tickets/1',
    })
  })
})
