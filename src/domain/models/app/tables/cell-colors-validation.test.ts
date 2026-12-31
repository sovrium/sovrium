/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateCellColors } from './cell-colors-validation'

describe('validateCellColors', () => {
  test('a table keyed by several fields cannot keep cell colours, and is named', () => {
    const ledger = {
      name: 'ledger_lines',
      cellColors: true,
      primaryKey: { fields: ['batch', 'line_no'] },
    }
    expect(validateCellColors({ tables: [ledger] })).toBe(
      `Table "ledger_lines": cellColors needs records identified by a single field, and this table's primary key spans several`
    )
  })

  test('a composite key over the one field id, and a table keeping no colours, are accepted', () => {
    expect(
      validateCellColors({
        tables: [
          { name: 'budgets', cellColors: true, primaryKey: { fields: ['id'] } },
          { name: 'budgets_plain', cellColors: true },
          { name: 'ledger_lines', cellColors: false, primaryKey: { fields: ['batch', 'line_no'] } },
        ],
      })
    ).toBe(true)
  })
})
