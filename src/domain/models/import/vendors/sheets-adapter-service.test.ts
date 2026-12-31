/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { adaptSheetsSnapshot, SHEETS_SPREADSHEET_PATH } from './sheets-adapter-service'

const str = (value: string) => ({ effectiveValue: { stringValue: value } })
const num = (value: number, type?: string) => ({
  effectiveValue: { numberValue: value },
  ...(type === undefined ? {} : { effectiveFormat: { numberFormat: { type } } }),
})
const dropdown = (value: string) => ({
  ...str(value),
  dataValidation: { condition: { type: 'ONE_OF_LIST', values: [{ userEnteredValue: 'Free' }] } },
})

const spreadsheet = {
  properties: { title: 'CRM' },
  sheets: [
    { properties: { sheetId: 0, title: 'Contacts', sheetType: 'GRID' } },
    {
      properties: { sheetId: 7, title: 'Deals', sheetType: 'GRID' },
      tables: [
        {
          name: 'Pipeline',
          range: { startRowIndex: 1, endRowIndex: 3, startColumnIndex: 1, endColumnIndex: 3 },
          columnProperties: [{ columnIndex: 1, columnName: 'Amount', columnType: 'DOUBLE' }],
        },
      ],
    },
    { properties: { sheetId: 9, title: 'Chart', sheetType: 'OBJECT' } },
  ],
}

const rows = (sheetId: number, rowData: readonly (readonly unknown[])[], startRow = 0) => ({
  sheets: [
    {
      properties: { sheetId },
      data: [{ startRow, startColumn: 0, rowData: rowData.map((values) => ({ values })) }],
    },
  ],
})

const files = new Map<string, unknown>([
  [SHEETS_SPREADSHEET_PATH, spreadsheet],
  [
    'raw/sheets/0/rows-0001.json',
    rows(0, [
      [str('Name'), str('Plan'), str('Since'), str('Total')],
      [
        str('Ada'),
        dropdown('Free'),
        num(45_580, 'DATE'),
        { ...num(12), userEnteredValue: { formulaValue: '=1' } },
      ],
    ]),
  ],
  [
    'raw/sheets/0/rows-0002.json',
    rows(0, [[str('Grace'), dropdown('Gold'), num(45_581, 'DATE')]], 2),
  ],
  [
    'raw/sheets/7/rows-0001.json',
    rows(7, [
      [str('ignored')],
      [str('x'), str('Deal'), str('Amount')],
      [str('x'), str('Big'), num(10)],
    ]),
  ],
])

const read = adaptSheetsSnapshot({ spreadsheetId: 'sheet1', files })
const [contacts, pipeline] = read.base.tables

describe('adaptSheetsSnapshot', () => {
  test('makes one table per grid sheet, or per table a sheet declares', () => {
    expect(read.base.name).toBe('CRM')
    expect(read.base.tables.map((table) => table.name)).toEqual(['Contacts', 'Pipeline'])
  })

  test('types columns from the dropdown, the number format and the values', () => {
    expect(contacts?.fields.map((field) => [field.name, field.sourceType])).toEqual([
      ['Name', 'text'],
      ['Plan', 'list-validation'],
      ['Since', 'date'],
      ['Total', 'integer'],
    ])
    expect(contacts?.fields[1]?.options).toEqual({ choices: [{ name: 'Free' }] })
    expect(contacts?.records.map((record) => record.values['col3'])).toEqual([
      '2024-10-15',
      '2024-10-16',
    ])
  })

  test("reads a declared table's range and column type, keyed by row position", () => {
    expect(pipeline?.fields.map((field) => [field.name, field.sourceType])).toEqual([
      ['Deal', 'text'],
      ['Amount', 'decimal'],
    ])
    expect(read.identities).toEqual({ Contacts: 'row-position', Pipeline: 'row-position' })
  })

  test('names a chart sheet and the formulas whose values were kept', () => {
    expect(read.base.neverImportable.map((item) => item.what)).toEqual([
      'Sheet "Chart"',
      'Formulas in Contacts: "Total"',
    ])
  })
})
