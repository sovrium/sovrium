/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { sendableAddress } from './request-address'

describe('sendableAddress', () => {
  test('hands back an address with nothing to fill when a request may be sent to it', async () => {
    expect(await sendableAddress('/api/auth/admin/ban-user', undefined)).toBe(
      '/api/auth/admin/ban-user'
    )
    expect(await sendableAddress('https://hooks.example.com/x?id=7', { id: 1 })).toBe(
      'https://hooks.example.com/x?id=7'
    )
  })

  test('fills a row value as one value', async () => {
    expect(await sendableAddress('/api/tables/docs/records/$record.slug', { slug: 'v1.2' })).toBe(
      '/api/tables/docs/records/v1.2'
    )
  })

  test.each([
    ['refused:', undefined],
    ['//elsewhere.example/x', undefined],
    ['javascript:void(0)', undefined],
    ['/api/tables/docs/records/$record.slug', { slug: 'a/b' }],
    ['$record.website', { website: 'https://elsewhere.example/x' }],
  ] as const)('throws for %p, so nothing is sent', async (url, record) => {
    await expect(sendableAddress(url, record)).rejects.toThrow(TypeError)
  })
})
