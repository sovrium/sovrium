/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { adaptTabularGrid } from './tabular-adapter-service'

describe('adaptTabularGrid', () => {
  test('types each column and keys records by a distinct id column', () => {
    const { base, identities } = adaptTabularGrid('csv', 'invoices', [
      ['id', 'Number', 'Amount', 'Paid'],
      ['inv_1', 'F-1', '4800.00', 'true'],
      ['inv_2', 'F-2', '12.5', 'false'],
    ])
    const [table] = base.tables
    expect(identities).toEqual({ invoices: 'source-id' })
    expect(table?.fields.map((field) => [field.name, field.sourceType])).toEqual([
      ['Number', 'text'],
      ['Amount', 'decimal'],
      ['Paid', 'boolean'],
    ])
    expect(table?.records[0]).toEqual({
      sourceId: 'inv_1',
      values: { col2: 'F-1', col3: 4800, col4: true },
    })
  })

  test('keys records by row position without a usable id column', () => {
    const { base, identities } = adaptTabularGrid('csv', 'leads', [
      ['Name', 'id'],
      ['Inès', 'a'],
      ['Ahmed', 'a'],
    ])
    expect(identities).toEqual({ leads: 'row-position' })
    expect(base.tables[0]?.records.map((record) => record.sourceId)).toEqual(['row-1', 'row-2'])
    expect(base.tables[0]?.fields.map((field) => field.name)).toEqual(['Name', 'id'])
  })

  test('marks a column typed as text by a value its date-time field would refuse, with its row', () => {
    const { base } = adaptTabularGrid('csv', 'visits', [
      ['Visitor', 'Arrived', 'Badge printed'],
      ['Inès Moreau', '2026-03-01 10:00', '2026-03-01 10:02'],
      ['Malik Diop', '2026-03-03 09:15', '0000-01-01 10:00'],
    ])
    const fields = base.tables[0]?.fields ?? []
    expect(fields.find((field) => field.name === 'Badge printed')?.refusedValue).toEqual({
      kind: 'datetime',
      value: '0000-01-01 10:00',
      record: 'row-2',
    })
    expect(fields.find((field) => field.name === 'Arrived')?.refusedValue).toBeUndefined()
    expect(fields.find((field) => field.name === 'Visitor')?.refusedValue).toBeUndefined()
  })

  test('names the refused value by the id column when the file has one', () => {
    const { base } = adaptTabularGrid('csv', 'shops', [
      ['id', 'Last order'],
      ['s-1', '18:30'],
      ['s-2', '25:00'],
    ])
    expect(base.tables[0]?.fields[0]?.refusedValue).toEqual({
      kind: 'time',
      value: '25:00',
      record: 's-2',
    })
  })

  test('strips a formula guard and skips blank rows', () => {
    const { base } = adaptTabularGrid('csv', 'notes', [['Note'], ["'=1+1"], ['', ''], ['plain']])
    expect(base.tables[0]?.records.map((record) => record.values['col1'])).toEqual([
      '=1+1',
      'plain',
    ])
  })
})

describe('adaptTabularGrid with a tool layout', () => {
  test('keys by the named id column, reads the creation column and drops system columns', () => {
    const read = adaptTabularGrid(
      'csv',
      'items',
      [
        ['Name', 'Record', 'Created', 'Edited'],
        ['Ada', 'r1', '2026-10-01T00:00:00Z', 'x'],
      ],
      { idHeader: 'Record', createdAtHeader: 'Created', dropHeaders: ['Edited'] }
    )
    const [table] = read.base.tables
    expect(table?.fields.map((field) => field.name)).toEqual(['Name'])
    expect(table?.records[0]).toEqual({
      sourceId: 'r1',
      values: { col1: 'Ada' },
      createdAt: '2026-10-01T00:00:00Z',
    })
  })
})

describe('adaptTabularGrid with declared columns', () => {
  const grid = [
    ['Plan', 'Signed', 'Price'],
    ['Pro', '2024-10-16', '€49.00'],
    ['Gold', 'never', '€0.00'],
  ]

  test('keeps a declared dropdown with its choices, whatever the values', () => {
    const read = adaptTabularGrid('google-sheets', 'Sheet', grid, {
      declared: [{ kind: 'list-validation', options: { choices: [{ name: 'Pro' }] } }],
    })
    expect(read.base.tables[0]?.fields[0]).toEqual({
      sourceId: 'col1',
      name: 'Plan',
      sourceType: 'list-validation',
      options: { choices: [{ name: 'Pro' }] },
    })
  })

  test('trusts another declared kind only when every value fits it', () => {
    const read = adaptTabularGrid('google-sheets', 'Sheet', grid, {
      declared: [undefined, { kind: 'date' }, { kind: 'currency', options: { symbol: '€' } }],
    })
    const [, signed, price] = read.base.tables[0]?.fields ?? []
    expect(signed?.sourceType).toBe('text')
    expect(price).toMatchObject({ sourceType: 'currency', options: { symbol: '€' } })
  })
})
