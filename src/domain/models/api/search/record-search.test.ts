/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { recordSearchResponseSchema } from './record-search'

describe('recordSearchResponseSchema', () => {
  test('accepts groups in the asked order, a hit with and without a page', () => {
    const body = {
      query: 'refund',
      groups: [
        {
          table: 'guides',
          total: 7,
          records: [{ id: '12', title: 'Refund a card payment', href: '/guides/12' }],
        },
        { table: 'questions', total: 1, records: [{ id: '3', title: 'Can I get a refund?' }] },
      ],
    }
    const decoded = decodeOrThrow(recordSearchResponseSchema)(body)
    expect(decoded).toEqual(body as never)
    expect(decoded.groups.map((group) => group.table)).toEqual(['guides', 'questions'])
  })

  test('accepts the empty answer: nothing matched, or the query was too short', () => {
    expect(decodeOrThrow(recordSearchResponseSchema)({ query: 'r', groups: [] }).groups).toEqual([])
  })

  test('rejects a group without its total, and a fractional total', () => {
    expect(() =>
      decodeOrThrow(recordSearchResponseSchema)({
        query: 'refund',
        groups: [{ table: 'guides', records: [] }],
      })
    ).toThrow()
    expect(() =>
      decodeOrThrow(recordSearchResponseSchema)({
        query: 'refund',
        groups: [{ table: 'guides', total: 1.5, records: [] }],
      })
    ).toThrow()
  })
})
