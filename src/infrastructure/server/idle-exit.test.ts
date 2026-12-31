/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { trackRequest } from './idle-exit'

describe('trackRequest', () => {
  test('returns a synchronous result unchanged', () => {
    expect(trackRequest(() => 'response')).toBe('response')
  })

  test('resolves an asynchronous result unchanged', async () => {
    expect(await trackRequest(async () => 'later')).toBe('later')
  })

  test('rethrows a synchronous throw and a rejection', async () => {
    expect(() =>
      trackRequest(() => {
        throw new Error('boom')
      })
    ).toThrow('boom')
    await expect(trackRequest(() => Promise.reject(new Error('later boom')))).rejects.toThrow(
      'later boom'
    )
  })
})
