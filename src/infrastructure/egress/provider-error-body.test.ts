/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { providerErrorBody } from './provider-error-body'

describe('providerErrorBody', () => {
  test('a key the provider quotes is removed before the body reaches a message', () => {
    const key = 'sk-proj-EXAMPLE-NOT-A-REAL-KEY'
    const body = providerErrorBody(`{"error":{"message":"Incorrect API key provided: ${key}"}}`)
    expect(body).not.toContain(key)
    expect(body).toContain('Incorrect API key provided')
  })

  test('a body is kept to its first 200 characters', () => {
    expect(providerErrorBody('x'.repeat(500))).toHaveLength(200)
    expect(providerErrorBody('provider said no')).toBe('provider said no')
  })
})
