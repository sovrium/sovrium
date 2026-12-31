/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { getPhysicalTableName } from './lookup-view-generators'
import type { Table } from '@/domain/models/app/tables'

const table = (fields: readonly object[]): Table =>
  ({ id: 1, name: 'correspondances', fields }) as unknown as Table

describe('getPhysicalTableName', () => {
  test('a plain table is its own relation', () => {
    expect(getPhysicalTableName(table([{ id: 1, name: 'label', type: 'single-line-text' }]))).toBe(
      'correspondances'
    )
  })

  test.each(['lookup', 'rollup', 'count'])(
    'a table with a %s field lives in <name>_base',
    (type) => {
      expect(
        getPhysicalTableName(
          table([
            { id: 1, name: 'label', type: 'single-line-text' },
            {
              id: 2,
              name: 'computed',
              type,
              relationshipField: 'programme',
              relatedField: 'nom',
              aggregation: 'count',
            },
          ])
        )
      ).toBe('correspondances_base')
    }
  )
})
