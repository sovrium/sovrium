/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { TableRetentionSchema } from './retention'

const decode = Schema.decodeUnknownSync(TableRetentionSchema)

describe('TableRetentionSchema', () => {
  test('accepts a field and a whole number of days', () => {
    expect(decode({ field: 'received_at', days: 30 })).toEqual({ field: 'received_at', days: 30 })
  })

  test('accepts a window with no field, which counts from the creation time', () => {
    expect(decode({ days: 7 })).toEqual({ days: 7 })
  })

  test('accepts the bounds of the window', () => {
    expect(decode({ days: 1 }).days).toBe(1)
    expect(decode({ days: 36_500 }).days).toBe(36_500)
  })

  test('refuses a window of zero, negative, fractional or excessive days', () => {
    expect(() => decode({ days: 0 })).toThrow()
    expect(() => decode({ days: -3 })).toThrow()
    expect(() => decode({ days: 1.5 })).toThrow()
    expect(() => decode({ days: 36_501 })).toThrow()
  })

  test('refuses a window with no days', () => {
    expect(() => decode({ field: 'received_at' })).toThrow()
  })

  test('refuses an empty field name', () => {
    expect(() => decode({ field: '', days: 30 })).toThrow()
  })
})
