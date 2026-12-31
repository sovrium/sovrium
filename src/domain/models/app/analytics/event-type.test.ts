/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AnalyticsEventTypeSchema } from './event-type'

describe('AnalyticsEventTypeSchema', () => {
  test('accepts page_view', () => {
    const result = Schema.decodeSync(AnalyticsEventTypeSchema)('page_view')
    expect(result).toBe('page_view')
  })

  test('accepts track', () => {
    const result = Schema.decodeSync(AnalyticsEventTypeSchema)('track')
    expect(result).toBe('track')
  })

  test('rejects unknown event type', () => {
    expect(() => Schema.decodeUnknownSync(AnalyticsEventTypeSchema)('unknown')).toThrow()
  })
})
