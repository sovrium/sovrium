/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { viewGrantAdmits } from './view-read-grant-service'

const admin = { role: 'admin', groups: [] } as const
const member = { role: 'member', groups: [] } as const
const visitor = { role: 'guest', groups: [], anonymous: true } as const

const QUERY = 'SELECT status, COUNT(*) AS orders FROM orders GROUP BY status'

describe('viewGrantAdmits', () => {
  test('a described view with no grant inherits its table read', () => {
    expect(viewGrantAdmits({}, member, true)).toBe(true)
    expect(viewGrantAdmits({}, member, false)).toBe(false)
  })

  test('a described view grant admits the roles it lists, and public admits a visitor', () => {
    expect(viewGrantAdmits({ permissions: { read: ['member'] } }, member, false)).toBe(true)
    expect(viewGrantAdmits({ permissions: { public: true } }, visitor, false)).toBe(true)
  })

  test('a view written as a query admits nobody, whatever it declares and whoever asks', () => {
    const grants = [
      undefined,
      { read: ['member'] },
      { read: 'all' },
      { read: 'authenticated' },
      { public: true },
    ]
    for (const permissions of grants) {
      const view = permissions === undefined ? { query: QUERY } : { query: QUERY, permissions }
      for (const caller of [admin, member, visitor]) {
        expect(viewGrantAdmits(view, caller, true)).toBe(false)
      }
    }
  })
})
