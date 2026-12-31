/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { favoriteListResponseSchema, recentListResponseSchema } from './entity-lists'

describe('favoriteListResponseSchema', () => {
  test('accepts a record favorite and a page favorite, keys in their order', () => {
    const body = [
      {
        id: '5e1c6f2a',
        entityType: 'record',
        entityId: '42',
        tableId: 'tickets',
        createdAt: '2026-10-30T09:15:00.000Z',
      },
      {
        id: '77ab20c1',
        entityType: 'page',
        entityId: '/pricing',
        tableId: null,
        createdAt: '2026-10-29 18:02:11',
      },
    ]
    const decoded = decodeOrThrow(favoriteListResponseSchema)(body)
    expect(decoded).toEqual(body)
    expect(Object.keys(decoded[0]!)).toEqual([
      'id',
      'entityType',
      'entityId',
      'tableId',
      'createdAt',
    ])
  })

  test('accepts an empty list', () => {
    expect(decodeOrThrow(favoriteListResponseSchema)([])).toEqual([])
  })

  test('rejects a favorite with no timestamp', () => {
    expect(() =>
      decodeOrThrow(favoriteListResponseSchema)([
        { id: 'a', entityType: 'page', entityId: '/', tableId: null },
      ])
    ).toThrow()
  })
})

describe('recentListResponseSchema', () => {
  test('accepts a recent item stamped with its view, keys in their order', () => {
    const body = [
      {
        id: '09dd41be',
        entityType: 'record',
        entityId: '42',
        tableId: 'tickets',
        viewedAt: '2026-10-30T09:15:00.000Z',
      },
    ]
    const decoded = decodeOrThrow(recentListResponseSchema)(body)
    expect(decoded).toEqual(body)
    expect(Object.keys(decoded[0]!)).toEqual([
      'id',
      'entityType',
      'entityId',
      'tableId',
      'viewedAt',
    ])
  })
})
