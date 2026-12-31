/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { REFUSED_ENDPOINT } from './endpoint-value'
import { isOwnApiReadAddress } from './own-api-read-address'

describe('isOwnApiReadAddress', () => {
  test.each([
    '/api/tables/products/records',
    '/api/tables/products/records?limit=5&status=open',
    '/api/admin/automations/runs/0f1e2d3c-4b5a-6978-8a9b-0c1d2e3f4a5b',
    '/api/admin/buckets/r%C3%A9sum%C3%A9s/files',
    '/api/admin/users/enduser%40example.com',
    '/api/admin/releases/v1.2',
    '/api/admin/reports/report.final',
    '/api/admin/buckets/100%25/files',
    '/api/admin/forms/a%2Bb/submissions',
    'https://app.example.com/api/tables/products/records',
  ])('reads %s', (address) => {
    expect(isOwnApiReadAddress(address)).toBe(true)
  })

  test('a page route is never read on the render path', () => {
    expect(isOwnApiReadAddress('/items/products')).toBe(false)
    expect(isOwnApiReadAddress('/')).toBe(false)
    expect(isOwnApiReadAddress('/api')).toBe(false)
    expect(isOwnApiReadAddress('')).toBe(false)
  })

  test('a function endpoint is never read; a webhook a page declares as its read is', () => {
    expect(isOwnApiReadAddress('/fn/checkout')).toBe(false)
    expect(isOwnApiReadAddress('/api/automations/orders-read/webhook')).toBe(true)
  })

  test('an address with a dot segment, in any spelling, is never read', () => {
    ;[
      '/api/tables/./records',
      '/api/tables/../records',
      '/api/tables/%2e%2e/records',
      '/api/tables/%2E%2E/records',
      '/api/tables/.%2e/records',
      '/api/tables/%2e/records',
      '/api/tables/x/..',
    ].forEach((address) => expect(isOwnApiReadAddress(address)).toBe(false))
  })

  test('an address with a backslash, a fragment, a space or a control character is never read', () => {
    ;[
      '/api/tables\\x/records',
      '/api/tables/x/records#top',
      '/api/tables/x /records',
      '/api/tables/x/records ',
      '/api/tables/x\t/records',
      '/api/tables/x\n/records',
    ].forEach((address) => expect(isOwnApiReadAddress(address)).toBe(false))
  })

  test('a protocol-relative address is never read', () => {
    expect(isOwnApiReadAddress('//elsewhere.example/api/tables/x/records')).toBe(false)
  })

  test('the refused endpoint is refused by construction', () => {
    expect(isOwnApiReadAddress(REFUSED_ENDPOINT)).toBe(false)
  })
})
