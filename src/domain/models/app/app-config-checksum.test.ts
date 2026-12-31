/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { computeAppConfigChecksum } from './app-config-checksum'

const app = {
  name: 'ledger',
  tables: [{ name: 'deals', fields: [{ name: 'value', type: 'decimal' }] }],
  pages: [{ name: 'board', path: '/board' }],
}

describe('computeAppConfigChecksum', () => {
  test('equal content gives an equal digest, whatever the key order', () => {
    const reordered = {
      pages: [{ path: '/board', name: 'board' }],
      tables: [{ fields: [{ type: 'decimal', name: 'value' }], name: 'deals' }],
      name: 'ledger',
    }
    expect(computeAppConfigChecksum(reordered)).toBe(computeAppConfigChecksum(app))
    expect(computeAppConfigChecksum(app)).toMatch(/^[0-9a-f]{64}$/)
  })

  test('a changed grant, page or table changes the digest', () => {
    const base = computeAppConfigChecksum(app)
    const granted = {
      ...app,
      tables: [{ ...app.tables[0], permissions: { read: ['admin'] } }],
    }
    const paged = { ...app, pages: [{ name: 'board', path: '/ledger' }] }
    const retyped = {
      ...app,
      tables: [{ name: 'deals', fields: [{ name: 'value', type: 'integer' }] }],
    }
    expect(new Set([base, ...[granted, paged, retyped].map(computeAppConfigChecksum)]).size).toBe(4)
  })

  test('the order of a list is content', () => {
    const two = { tables: [{ name: 'a' }, { name: 'b' }] }
    const swapped = { tables: [{ name: 'b' }, { name: 'a' }] }
    expect(computeAppConfigChecksum(two)).not.toBe(computeAppConfigChecksum(swapped))
  })
})
