/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { ViewRefreshSchema } from './refresh'

const decode = Schema.decodeUnknownSync(ViewRefreshSchema)

describe('ViewRefreshSchema', () => {
  test('accepts a schedule and a key', () => {
    const refresh = { schedule: '*/5 * * * *', key: ['customer_id'] }
    expect(decode(refresh)).toEqual(refresh)
  })

  test('accepts an empty refresh block', () => {
    expect(decode({})).toEqual({})
  })

  test('refuses concurrently, which a key implies', () => {
    expect(() =>
      Schema.decodeUnknownSync(ViewRefreshSchema)(
        { concurrently: true, key: ['customer_id'] },
        { onExcessProperty: 'error' }
      )
    ).toThrow()
  })

  test('refuses an empty key list and an empty schedule', () => {
    expect(() => decode({ key: [] })).toThrow()
    expect(() => decode({ schedule: '' })).toThrow()
  })
})
