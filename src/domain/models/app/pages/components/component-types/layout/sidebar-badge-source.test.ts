/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { SidebarBadgeSourceSchema } from './sidebar-badge-source'

describe('SidebarBadgeSourceSchema', () => {
  const decode = Schema.decodeUnknownSync(SidebarBadgeSourceSchema)

  test('decodes an endpoint, a value path and a destructive variant', () => {
    const source = {
      endpoint: '/api/admin/automations/runs',
      valuePath: 'summary.failed',
      variant: 'destructive',
    } as const
    expect(decode(source)).toEqual(source)
  })

  test('accepts the endpoint alone', () => {
    expect(decode({ endpoint: '/api/admin/tables/overview' })).toEqual({
      endpoint: '/api/admin/tables/overview',
    })
  })

  test('refuses another origin, an empty value path and an unknown variant', () => {
    expect(() => decode({ endpoint: 'https://example.com/count' })).toThrow()
    expect(() => decode({ endpoint: '/api/x', valuePath: '' })).toThrow()
    expect(() => decode({ endpoint: '/api/x', variant: 'warning' })).toThrow()
  })
})
