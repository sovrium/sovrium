/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { tableHasIdColumn } from './id-column-service'

const title = { name: 'title', type: 'single-line-text' }

describe('tableHasIdColumn', () => {
  test('a table keeps its automatic id, or declares one', () => {
    expect(tableHasIdColumn({ fields: [title] })).toBe(true)
    expect(tableHasIdColumn({ fields: [{ name: 'id', type: 'integer' }, title] })).toBe(true)
  })

  test('a composite key over other columns suppresses the id; one including id keeps it', () => {
    expect(
      tableHasIdColumn({ fields: [title], primaryKey: { type: 'composite', fields: ['title'] } })
    ).toBe(false)
    expect(
      tableHasIdColumn({
        fields: [title],
        primaryKey: { type: 'composite', fields: ['id', 'title'] },
      })
    ).toBe(true)
  })
})
