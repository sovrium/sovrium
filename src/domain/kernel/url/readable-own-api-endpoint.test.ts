/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { REFUSED_ENDPOINT } from './endpoint-value'
import { isReadableOwnApiEndpoint } from './readable-own-api-endpoint'

describe('isReadableOwnApiEndpoint', () => {
  test('a filled endpoint under the author prefix is read', () => {
    expect(isReadableOwnApiEndpoint('/api/tables/x/records')).toBe(true)
    expect(isReadableOwnApiEndpoint('/api/runs/42?expand=1', '/api/runs/:runId')).toBe(true)
  })

  test('nothing outside /api/ is read, nor a path outside the template', () => {
    expect(isReadableOwnApiEndpoint('/items/x')).toBe(false)
    expect(isReadableOwnApiEndpoint('/api/runs/42/x', '/api/runs/:runId')).toBe(false)
    expect(isReadableOwnApiEndpoint('/api/other/42', '/api/runs/:runId')).toBe(false)
    expect(isReadableOwnApiEndpoint(REFUSED_ENDPOINT)).toBe(false)
  })
})
