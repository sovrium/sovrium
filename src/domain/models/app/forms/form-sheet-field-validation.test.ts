/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateFormSheetFields } from './form-sheet-field-validation'

const tables = [
  {
    name: 'budgets',
    fields: [
      { name: 'title', type: 'single-line-text' },
      { name: 'workbook', type: 'sheet' },
    ],
  },
]

const form = (fields: readonly string[], mapping?: Record<string, string>) => ({
  name: 'new-budget',
  submitTo: { table: 'budgets', ...(mapping === undefined ? {} : { mapping }) },
  fields: fields.map((column) => ({ kind: 'table-field', column })),
})

describe('a form naming a sheet field', () => {
  const refusal =
    'Form "new-budget" names the sheet field "workbook": a sheet is edited on a page by a spreadsheet component, never in a form'

  test('is refused, as a question or as a mapping target', () => {
    expect(validateFormSheetFields([form(['title', 'workbook'])], tables)).toBe(refusal)
    expect(validateFormSheetFields([form(['title'], { notes: 'workbook' })], tables)).toBe(refusal)
  })

  test('the same form without it passes', () => {
    expect(validateFormSheetFields([form(['title'])], tables)).toBeUndefined()
  })
})
