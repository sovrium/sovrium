/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { offeredValuesRefusal } from './offered-records-param'

describe('offeredValuesRefusal', () => {
  test('holds each typed value to 1,000 characters and each list to 500 values', () => {
    expect(offeredValuesRefusal({ company: 'c'.repeat(1001) })).toContain('1000')
    expect(offeredValuesRefusal({ tags: Array.from({ length: 501 }, (_, i) => i) })).toContain(
      '500'
    )
    expect(offeredValuesRefusal({ company: 'c'.repeat(1000), tags: [1, 2] })).toBeUndefined()
    expect(offeredValuesRefusal(undefined)).toBeUndefined()
  })
})
