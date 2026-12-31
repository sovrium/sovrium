/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { isBrowserFetched, prepassCensus } from './source-prepass'

const requested = new Map([
  ['/users', ['http://localhost:1/_admin/users', 'http://localhost:1/api/admin/users?page=1']],
  ['/env', ['http://localhost:1/_admin/env']],
])

const job = (route: string, endpoint?: string) => ({
  route,
  ...(endpoint === undefined ? {} : { source: { endpoint, components: [] } }),
})

describe('isBrowserFetched', () => {
  test('a source the page requested is browser-fetched; one it never requested is server-fetched', () => {
    expect(isBrowserFetched(job('/users', '/api/admin/users'), requested)).toBe(true)
    expect(isBrowserFetched(job('/env', '/api/admin/env'), requested)).toBe(false)
    expect(isBrowserFetched(job('/missing', '/api/admin/x'), requested)).toBe(false)
  })

  test('a job with no source is never marked', () => {
    expect(isBrowserFetched(job('/env'), requested)).toBe(true)
  })
})

describe('prepassCensus', () => {
  test('counts distinct pairs, each preset counted once', () => {
    expect(
      prepassCensus(
        [
          job('/users', '/api/admin/users'),
          job('/users', '/api/admin/users'),
          job('/env', '/api/admin/env'),
          job('/x'),
        ],
        requested
      )
    ).toBe('2 pairs, 1 browser-fetched, 1 server-fetched')
  })
})
