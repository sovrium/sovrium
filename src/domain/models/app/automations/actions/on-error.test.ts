/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { OnErrorSchema } from './on-error'

describe('OnErrorSchema (re-export of ActionResponseSchema)', () => {
  const decode = Schema.decodeUnknownSync(OnErrorSchema)

  test('accepts empty response (all fields optional)', () => {
    const result = decode({})
    expect(result).toBeDefined()
  })

  test('accepts response with navigate', () => {
    const result = decode({ navigate: '/error-page' })
    expect(result.navigate).toBe('/error-page')
  })

  test('accepts response with toast', () => {
    const result = decode({ toast: { message: 'Failed', variant: 'error' } })
    expect(result.toast?.message).toBe('Failed')
  })
})
