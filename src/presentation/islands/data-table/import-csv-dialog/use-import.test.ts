/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { reportedRows } from './use-import'
import type { ImportRow } from './types'

const rows: readonly ImportRow[] = [
  { cells: ['Ana', 'Horizon'], record: { fields: { name: 'Ana', company: 'Horizon' } } },
  { cells: ['Bo', 'Nordic'], record: { fields: { name: 'Bo', company: 'Nordic' } } },
  { cells: ['Cy', ''], record: { fields: { name: 'Cy', company: '' } } },
]

describe('reportedRows', () => {
  test('gives a row one line, with every reason once', () => {
    const [ana, bo] = rows as [ImportRow, ImportRow]
    expect(
      reportedRows([
        { row: ana, reason: 'one' },
        { row: bo, reason: 'one' },
        { row: ana, reason: 'two' },
        { row: ana, reason: 'one' },
      ])
    ).toEqual([
      { cells: ['Ana', 'Horizon'], reason: 'one; two' },
      { cells: ['Bo', 'Nordic'], reason: 'one' },
    ])
  })
})
