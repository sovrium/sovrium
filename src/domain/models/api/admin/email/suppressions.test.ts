/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import {
  liftEmailSuppressionRequestSchema,
  liftEmailSuppressionResponseSchema,
} from './suppressions'

describe('liftEmailSuppressionRequestSchema', () => {
  const decode = Schema.decodeUnknownSync(liftEmailSuppressionRequestSchema)

  test('decodes an address with a category, and one forced without', () => {
    expect(decode({ address: 'ann@example.com', category: 'digest' }).category).toBe('digest')
    expect(decode({ address: 'ann@example.com', force: true }).force).toBe(true)
  })

  test('accepts a dropped optional key arriving as undefined', () => {
    expect(decode({ address: 'ann@example.com', category: undefined }).category).toBeUndefined()
  })

  test('refuses a missing address, a category that is not a slug and a non-boolean force', () => {
    expect(() => decode({ category: 'digest' })).toThrow()
    expect(() => decode({ address: 'ann@example.com', category: 'Weekly Digest' })).toThrow()
    expect(() => decode({ address: 'ann@example.com', force: 'yes' })).toThrow()
  })
})

describe('liftEmailSuppressionResponseSchema', () => {
  const decode = Schema.decodeUnknownSync(liftEmailSuppressionResponseSchema)

  test('decodes the count and the category, null for every category', () => {
    expect(decode({ lifted: 2, category: null })).toEqual({ lifted: 2, category: null })
    expect(() => decode({ lifted: -1, category: 'digest' })).toThrow()
  })
})
