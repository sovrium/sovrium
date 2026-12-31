/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateSpreadsheetBindings } from './spreadsheet-binding-validation'

const configWith = (component: Record<string, unknown>) => ({
  tables: [
    {
      name: 'budgets',
      fields: [
        { name: 'title', type: 'single-line-text' },
        { name: 'workbook', type: 'sheet' },
      ],
    },
  ],
  pages: [
    {
      name: 'budget',
      path: '/budgets/:id',
      components: [{ type: 'section', children: [{ type: 'spreadsheet', ...component }] }],
    },
  ],
})

describe('validateSpreadsheetBindings', () => {
  test('accepts a spreadsheet naming a sheet field of a declared table', () => {
    expect(
      validateSpreadsheetBindings(
        configWith({ table: 'budgets', record: '$param.id', field: 'workbook' })
      )
    ).toEqual([])
  })

  test('refuses a field that is not a sheet, or that the table does not have, naming it', () => {
    const [text] = validateSpreadsheetBindings(
      configWith({ table: 'budgets', record: '$param.id', field: 'title' })
    )
    expect(text).toContain('"title"')
    expect(text).toContain('Page "budget"')
    const [missing] = validateSpreadsheetBindings(
      configWith({ table: 'budgets', record: '1', field: 'forecast' })
    )
    expect(missing).toContain('"forecast"')
  })

  test('refuses a table the app does not declare, naming it', () => {
    const [refusal] = validateSpreadsheetBindings(
      configWith({ table: 'invoices', record: '$param.id', field: 'workbook' })
    )
    expect(refusal).toContain('"invoices"')
  })

  test('reads no config that holds no page', () => {
    expect(validateSpreadsheetBindings({})).toEqual([])
    expect(validateSpreadsheetBindings(undefined)).toEqual([])
  })
})
