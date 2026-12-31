/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { columnRefusal, outsideRowOf } from './outside-columns'

const table = {
  name: 'customers',
  source: {
    connection: 'ops-db',
    table: 'crm.customers',
    primaryKey: 'customer_id',
    columns: { email: 'email_address' },
  },
  fields: [
    { name: 'customer_id', type: 'integer' },
    { name: 'email', type: 'email' },
    { name: 'credit_limit', type: 'decimal' },
    { name: 'since', type: 'date' },
  ],
}

const columns = [
  { name: 'customer_id', dataType: 'integer' },
  { name: 'email_address', dataType: 'text' },
  { name: 'credit_limit', dataType: 'numeric' },
  { name: 'since', dataType: 'date' },
]

describe('the start column check', () => {
  test('accepts columns that hold their fields', () => {
    expect(columnRefusal(table, columns)).toBeUndefined()
  })

  test('names the table, the field and the column a field reads and the table lacks', () => {
    expect(columnRefusal(table, columns.slice(0, 3))).toBe(
      "Table 'customers' declares field 'since' on column 'since', which crm.customers does not have."
    )
  })

  test('names the type a field cannot hold', () => {
    const textual = columns.map((column) =>
      column.name === 'since' ? { ...column, dataType: 'text' } : column
    )
    expect(columnRefusal(table, textual)).toBe(
      "Table 'customers' declares field 'since' on column 'since' of type text, which a date field cannot hold."
    )
  })

  test('refuses an anonymise erasure that would empty a column refusing NULL, never the key', () => {
    const anonymising = {
      ...table,
      source: {
        ...table.source,
        personalData: { userField: 'email', erasure: 'anonymise' as const },
      },
    }
    const strict = columns.map((column) =>
      column.name === 'customer_id' ? { ...column, nullable: false } : column
    )
    expect(columnRefusal(anonymising, strict)).toBeUndefined()
    const refusing = strict.map((column) =>
      column.name === 'since' ? { ...column, nullable: false } : column
    )
    expect(columnRefusal(anonymising, refusing)).toBe(
      "Table 'customers' erases a person's rows by anonymise, which empties column 'since', and crm.customers does not allow it to be empty: declare erasure: delete, or allow the column to be empty."
    )
    expect(columnRefusal(table, refusing)).toBeUndefined()
  })

  test('names a primary key the table lacks', () => {
    expect(columnRefusal(table, columns.slice(1))).toContain(
      "primary key from column 'customer_id'"
    )
  })
})

describe('reading a row', () => {
  test('reads a decimal as its exact text, dates as ISO dates, the key as the id', () => {
    expect(
      outsideRowOf(
        table,
        ['email', 'credit_limit', 'since'],
        [3, 'a@b.example', '2500.00', new Date('2026-01-02T00:00:00Z')]
      )
    ).toEqual({
      id: '3',
      fields: { email: 'a@b.example', credit_limit: '2500.00', since: '2026-01-02' },
    })
  })

  // A `decimal` is answered as the exact text of the column, as on a table the
  // app stores (a string on the wire), and an `integer` beyond the safe range is
  // answered as its exact digits, never a rounded number.
  test('keeps a decimal and an integer beyond 2^53 exact', () => {
    const wide = {
      ...table,
      fields: [
        { name: 'customer_id', type: 'integer' },
        { name: 'ledger_total', type: 'decimal' },
        { name: 'loyalty_points', type: 'integer' },
      ],
    }
    expect(
      outsideRowOf(
        wide,
        ['ledger_total', 'loyalty_points'],
        ['9007199254740993', '12345678901234567.25', 9_007_199_254_740_993n]
      )
    ).toEqual({
      id: '9007199254740993',
      fields: { ledger_total: '12345678901234567.25', loyalty_points: '9007199254740993' },
    })
  })
})
