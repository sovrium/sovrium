/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { DataFilterSchema, DataSourceSchema } from './data-source'

/**
 * `pages/data-source.ts` re-exports the canonical `pages/components/data-source.ts`
 * schemas at the page tier, so `pages[].dataSource` can bind a table without
 * crossing into the components subtree. These tests pin what a page-level
 * binding must accept and refuse, read through the page-tier import.
 */
describe('pages/data-source DataSourceSchema', () => {
  const decode = Schema.decodeUnknownSync(DataSourceSchema)

  test('decodes a table binding with a filter and a sort', () => {
    const binding = {
      table: 'posts',
      filter: [{ field: 'status', operator: 'eq', value: 'published' }],
      sort: [{ field: 'createdAt', direction: 'desc' }],
    } as const
    expect(decode(binding)).toEqual(binding)
  })

  test('refuses a binding that names no table', () => {
    expect(() => decode({ filter: [] })).toThrow('["table"]')
  })
})

describe('pages/data-source DataFilterSchema', () => {
  const decode = Schema.decodeUnknownSync(DataFilterSchema)

  test('decodes a filter against the current user', () => {
    const filter = {
      field: 'owner',
      operator: 'eq',
      value: { kind: 'currentUser', path: { kind: 'scalar', name: 'id' } },
    } as const
    expect(decode(filter)).toEqual(filter)
  })

  test('refuses an operator outside the filter vocabulary', () => {
    expect(() => decode({ field: 'title', operator: 'like', value: 'x' })).toThrow('["operator"]')
  })
})
