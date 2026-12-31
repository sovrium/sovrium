/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { retryAddressOf } from './read-failure-alert'

describe('retryAddressOf', () => {
  test('keeps the path and its query, less the content-only parameter', () => {
    expect(retryAddressOf('/orders/7', undefined)).toBe('/orders/7')
    expect(retryAddressOf('/orders', { page: '2', _partial: '1' })).toBe('/orders?page=2')
    expect(retryAddressOf('/orders', { _partial: '1' })).toBe('/orders')
  })

  test.each(['//elsewhere.example/orders', '/\\elsewhere.example', '/.//elsewhere.example'])(
    'a request path %p that would leave the site gives the empty address',
    (path) => {
      expect(retryAddressOf(path, undefined)).toBe('')
      expect(retryAddressOf(path, { page: '2' })).toBe('')
    }
  )
})
