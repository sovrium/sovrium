/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { pageSearchResponseSchema } from './page-search'

describe('pageSearchResponseSchema', () => {
  test('accepts a title hit and a text hit, keys in their order', () => {
    const body = [
      { kind: 'page', url: '/pricing', title: 'Pricing' },
      {
        kind: 'article',
        url: '/blog/launch',
        title: 'Launch notes',
        excerpt: 'our pricing changes in May',
        matchRange: [4, 11],
      },
    ]
    const decoded = decodeOrThrow(pageSearchResponseSchema)(body)
    expect(decoded).toEqual(body as never)
    expect(Object.keys(decoded[1]!)).toEqual(['kind', 'url', 'title', 'excerpt', 'matchRange'])
  })

  test('accepts the empty answer below the selectivity floor', () => {
    expect(decodeOrThrow(pageSearchResponseSchema)([])).toEqual([])
  })

  test('rejects a kind the corpus never holds', () => {
    expect(() =>
      decodeOrThrow(pageSearchResponseSchema)([{ kind: 'record', url: '/', title: 'Home' }])
    ).toThrow()
  })
})
