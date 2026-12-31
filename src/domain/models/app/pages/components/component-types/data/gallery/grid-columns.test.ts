/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { GalleryGridColumnsSchema } from './grid-columns'

describe('GalleryGridColumnsSchema', () => {
  const decode = Schema.decodeUnknownSync(GalleryGridColumnsSchema)

  test('accepts all breakpoints', () => {
    const result = decode({ mobile: 1, sm: 2, md: 2, lg: 3, xl: 4 })
    expect(result.mobile).toBe(1)
    expect(result.xl).toBe(4)
  })

  test('accepts partial breakpoints', () => {
    const result = decode({ mobile: 1, lg: 3 })
    expect(result.sm).toBeUndefined()
  })

  test('accepts empty object', () => {
    expect(decode({})).toBeDefined()
  })

  test('rejects column count of 0', () => {
    expect(() => decode({ mobile: 0 })).toThrow()
  })

  test('rejects column count > 6', () => {
    expect(() => decode({ lg: 7 })).toThrow()
  })
})
