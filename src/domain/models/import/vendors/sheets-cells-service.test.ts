/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { sheetCellOf } from './sheets-cells-service'

const formatted = (type: string, numberValue: number, extra: Record<string, unknown> = {}) => ({
  effectiveValue: { numberValue },
  effectiveFormat: { numberFormat: { type, ...extra } },
})

describe('sheetCellOf', () => {
  test('turns serial dates into ISO text from day zero 1899-12-30', () => {
    expect(sheetCellOf(formatted('DATE', 45_580)).value).toBe('2024-10-15')
    expect(sheetCellOf(formatted('DATE_TIME', 45_601.5)).value).toBe('2024-11-05T12:00:00')
    expect(sheetCellOf(formatted('TIME', 0.75)).value).toBe('18:00:00')
  })

  test('reads a percent as a percentage and a currency as the amount shown', () => {
    expect(sheetCellOf(formatted('PERCENT', 0.07)).value).toBe('7%')
    const euro = sheetCellOf({
      ...formatted('CURRENCY', 49, { pattern: '[$€]#,##0.00' }),
      formattedValue: '€49.00',
    })
    expect(euro).toMatchObject({ value: '€49.00', format: 'CURRENCY', symbol: '€' })
    expect(sheetCellOf(formatted('NUMBER', 3)).value).toBe(3)
  })

  test('reads a chip as its email or its link, and an error as nothing', () => {
    const person = {
      effectiveValue: { stringValue: 'Ada' },
      chipRuns: [{ startIndex: 0, chip: { personProperties: { email: 'ada@example.com' } } }],
    }
    expect(sheetCellOf(person).value).toBe('ada@example.com')
    const link = {
      effectiveValue: { stringValue: 'Doc' },
      chipRuns: [
        { startIndex: 0, chip: { richLinkProperties: { uri: 'https://docs.example/d' } } },
      ],
    }
    expect(sheetCellOf(link).value).toBe('https://docs.example/d')
    expect(sheetCellOf({ effectiveValue: { errorValue: { type: 'DIVIDE_BY_ZERO' } } }).value).toBe(
      undefined
    )
  })

  test('states its validation, its dropdown choices and whether it is a formula', () => {
    const cell = sheetCellOf({
      userEnteredValue: { formulaValue: '=A1' },
      effectiveValue: { stringValue: 'Pro' },
      dataValidation: {
        condition: {
          type: 'ONE_OF_LIST',
          values: [{ userEnteredValue: 'Free' }, { userEnteredValue: 'Pro' }],
        },
      },
    })
    expect(cell).toEqual({
      value: 'Pro',
      formula: true,
      validation: 'ONE_OF_LIST',
      choices: ['Free', 'Pro'],
    })
    expect(sheetCellOf({ effectiveValue: { boolValue: true } }).value).toBe(true)
    expect(sheetCellOf(undefined)).toEqual({ value: undefined, formula: false })
  })
})
