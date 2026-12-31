/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { SkeletonTypeLiteral, skeletonFields } from './skeleton'

describe('skeleton', () => {
  test('SkeletonTypeLiteral decodes "skeleton"', () => {
    const decode = Schema.decodeUnknownSync(SkeletonTypeLiteral)
    expect(decode('skeleton')).toBe('skeleton')
  })

  test('SkeletonTypeLiteral rejects invalid value', () => {
    const decode = Schema.decodeUnknownSync(SkeletonTypeLiteral)
    expect(() => decode('invalid')).toThrow()
  })

  test('decodes skeletonVariant, skeletonWidth, animate and refuses an invalid skeletonVariant', () => {
    const decode = Schema.decodeUnknownSync(Schema.Struct(skeletonFields))
    expect(decode({ skeletonVariant: 'circular', skeletonWidth: '3rem', animate: false })).toEqual({
      skeletonVariant: 'circular',
      skeletonWidth: '3rem',
      animate: false,
    })
    expect(() => decode({ skeletonVariant: 'square' })).toThrow('at ["skeletonVariant"]')
  })

  test('drops a visibility gate, which it does not carry', () => {
    expect(
      Schema.decodeUnknownSync(Schema.Struct(skeletonFields))({
        visibility: { when: 'authenticated' },
      })
    ).toEqual({})
  })

  test('skeletonFields contains expected keys', () => {
    expect('skeletonVariant' in skeletonFields).toBe(true)
    expect('skeletonWidth' in skeletonFields).toBe(true)
    expect('skeletonHeight' in skeletonFields).toBe(true)
    expect('animate' in skeletonFields).toBe(true)
    expect('props' in skeletonFields).toBe(true)
  })
})
