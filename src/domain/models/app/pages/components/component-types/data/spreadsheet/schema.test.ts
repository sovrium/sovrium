/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { SheetRecordReferenceSchema } from './schema'

describe('SheetRecordReferenceSchema', () => {
  const is = Schema.is(SheetRecordReferenceSchema)

  test('accepts a route parameter and a record id', () => {
    expect(is('$param.id')).toBe(true)
    expect(is('$param.budget_id')).toBe(true)
    expect(is('12')).toBe(true)
  })

  test('refuses another grammar and an empty reference', () => {
    expect(is('$route.id')).toBe(false)
    expect(is('$record.id')).toBe(false)
    expect(is('')).toBe(false)
  })
})
