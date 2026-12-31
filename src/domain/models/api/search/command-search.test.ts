/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { commandSearchResponseSchema } from './command-search'

describe('commandSearchResponseSchema', () => {
  test('carries a page and a record naming its table by address and by label', () => {
    const [page, record] = decodeOrThrow(commandSearchResponseSchema)([
      { entityType: 'page', entityId: '/pricing', label: 'Pricing', favorited: false },
      {
        entityType: 'record',
        entityId: '12',
        label: 'Oak worktop',
        tableName: 'products',
        tableLabel: 'Products',
        favorited: false,
        detailPath: '/products/12',
      },
    ])
    expect(page?.tableLabel).toBeUndefined()
    expect(record?.tableLabel).toBe('Products')
  })

  test('refuses a result of another kind', () => {
    expect(() =>
      decodeOrThrow(commandSearchResponseSchema)([
        { entityType: 'user', entityId: 'u', label: 'x', favorited: false },
      ])
    ).toThrow()
  })
})
