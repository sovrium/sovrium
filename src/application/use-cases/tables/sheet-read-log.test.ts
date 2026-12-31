/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { onceEachUnreadableSheet } from './sheet-read-log'

describe('the line about a broken sheet document', () => {
  test('is written once per document per process; a second document logs its own', () => {
    const lines: string[] = []
    const log = onceEachUnreadableSheet((table, id, field) => lines.push(`${table}/${id}/${field}`))
    log('budgets', '7', 'workbook')
    log('budgets', '7', 'workbook')
    log('budgets', '7', 'workbook')
    log('budgets', '8', 'workbook')
    expect(lines).toEqual(['budgets/7/workbook', 'budgets/8/workbook'])
  })

  test('remembers at most its bound, forgetting the oldest first', () => {
    const lines: string[] = []
    const log = onceEachUnreadableSheet((table, id) => lines.push(`${table}/${id}`), 2)
    log('budgets', '1', 'workbook')
    log('budgets', '2', 'workbook')
    log('budgets', '3', 'workbook')
    log('budgets', '1', 'workbook')
    log('budgets', '3', 'workbook')
    expect(lines).toEqual(['budgets/1', 'budgets/2', 'budgets/3', 'budgets/1'])
  })
})
