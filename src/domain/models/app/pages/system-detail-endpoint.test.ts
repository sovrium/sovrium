/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { buildDetailEndpointUrl } from './system-detail-endpoint'
import type { SystemDetailSource } from '@/domain/models/app/pages/components/system-detail-source'

const source = (over: Partial<SystemDetailSource> = {}): SystemDetailSource =>
  ({ endpoint: '/api/admin/links/:slug', param: 'slug', ...over }) as SystemDetailSource

describe('buildDetailEndpointUrl', () => {
  test('injects the id into the declared placeholder', () => {
    expect(buildDetailEndpointUrl(source(), 'spring-promo')).toBe('/api/admin/links/spring-promo')
  })

  test('defaults the placeholder to `:id`', () => {
    const withDefault = { endpoint: '/api/admin/runs/:id' } as SystemDetailSource
    expect(buildDetailEndpointUrl(withDefault, '42')).toBe('/api/admin/runs/42')
  })

  test('percent-encodes the id as one segment', () => {
    expect(buildDetailEndpointUrl(source(), 'a&b=c')).toBe('/api/admin/links/a%26b%3Dc')
  })

  test('leaves an endpoint declaring no placeholder untouched', () => {
    const noSlot = { endpoint: '/api/admin/me' } as SystemDetailSource
    expect(buildDetailEndpointUrl(noSlot, 'ignored')).toBe('/api/admin/me')
  })

  test('appends static query params', () => {
    const withQuery = source({ query: { expand: 'stats' } })
    expect(buildDetailEndpointUrl(withQuery, 'x')).toBe('/api/admin/links/x?expand=stats')
  })

  test('an id that cannot be one value names no endpoint', () => {
    ;['', '.', '..', '%2e%2e', 'a/b', 'a?b', 'a#b', 'a\\b'].forEach((id) => {
      expect(buildDetailEndpointUrl(source(), id)).toBeUndefined()
    })
  })

  test('an id with dots inside it, an address or a space is one value', () => {
    expect(buildDetailEndpointUrl(source(), 'v1.2')).toBe('/api/admin/links/v1.2')
    expect(buildDetailEndpointUrl(source(), 'a@b.c')).toBe('/api/admin/links/a%40b.c')
    expect(buildDetailEndpointUrl(source(), 'a b')).toBe('/api/admin/links/a%20b')
  })
})
