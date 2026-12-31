/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { RECORD_TEXT_KEY } from '@/domain/models/app/pages/substitute-record-vars'
import {
  storedValueText,
  formatRecordValue,
  pageRecordOf,
  recordTextFieldsOf,
} from './record-value-format'
import type { Tables } from '@/domain/models/app/tables'

const tables = [
  {
    id: 1,
    name: 'invoices',
    fields: [
      { id: 1, name: 'ref', type: 'single-line-text' },
      { id: 2, name: 'due', type: 'date' },
      { id: 3, name: 'paid_at', type: 'datetime', timeZone: 'Asia/Tokyo' },
    ],
  },
] as unknown as Tables

describe('pageRecordOf', () => {
  test('prints a formatted field under the text key and keeps the stored value', () => {
    const context = { locale: 'en-US', tables }
    const record = pageRecordOf(
      { id: 1, ref: 'A-1', due: '2025-03-14', paid_at: '2025-03-20T14:05:00Z' },
      'invoices',
      context
    )
    expect(record['due']).toBe('2025-03-14')
    expect(record[RECORD_TEXT_KEY]).toEqual({
      due: formatRecordValue('2025-03-14', {
        table: tables[0],
        fieldName: 'due',
        locale: 'en-US',
      }),
      paid_at: formatRecordValue('2025-03-20T14:05:00Z', {
        table: tables[0],
        fieldName: 'paid_at',
        locale: 'en-US',
      }),
    })
    // The field's own zone: 14:05 UTC is 11:05 PM in Tokyo.
    expect((record[RECORD_TEXT_KEY] as Record<string, string>)['paid_at']).toContain('11:05')
  })

  test('reads a date field on its UTC day, whoever the driver decoded it for', () => {
    const record = pageRecordOf({ due: new Date('2025-03-14T00:00:00Z') }, 'invoices', {
      locale: 'en-US',
      tables,
    })
    expect(record['due']).toBe('2025-03-14')
    expect((record[RECORD_TEXT_KEY] as Record<string, string>)['due']).toContain('14')
  })

  test('formats every row of a render alike, from one plan', () => {
    const context = { locale: 'fr', tables }
    const rows = ['2025-03-14', '2025-03-15'].map((due) =>
      pageRecordOf({ due }, 'invoices', context)
    )
    expect(rows.map((row) => (row[RECORD_TEXT_KEY] as Record<string, string>)['due'])).toEqual(
      ['2025-03-14', '2025-03-15'].map((due) =>
        formatRecordValue(due, { table: tables[0], fieldName: 'due', locale: 'fr' })
      )
    )
  })

  test('carries no text without a page context, and none for a null value', () => {
    expect(pageRecordOf({ due: '2025-03-14' }, 'invoices', undefined)).toEqual({
      due: '2025-03-14',
    })
    expect(pageRecordOf({ due: null }, 'invoices', { locale: 'en-US', tables })).toEqual({
      due: null,
    })
  })

  test('prints a labelled relationship or person by its label and keeps the stored id', () => {
    const record = pageRecordOf(
      { id: 1, ref: 'A-1', client: 7, owner: 'u-1', _display: { client: 'Acme', owner: 'Ada' } },
      'invoices',
      { locale: 'en-US', tables }
    )
    expect(record['client']).toBe(7)
    expect(record[RECORD_TEXT_KEY]).toEqual({ client: 'Acme', owner: 'Ada' })
  })

  test('joins a to-many link’s labels, and keeps text a joined row already carries', () => {
    const record = pageRecordOf(
      { id: 1, tags: [1, 2], _display: { tags: ['Red', 'Blue'] }, _text: { 'mark.note': 'Hi' } },
      'invoices',
      { locale: 'en-US', tables }
    )
    expect(record[RECORD_TEXT_KEY]).toEqual({ 'mark.note': 'Hi', tags: 'Red, Blue' })
  })

  test('names the account a user field holds under `<field>.name`, and only for a user field', () => {
    const roll = [
      {
        id: 3,
        name: 'attendances',
        fields: [
          { id: 1, name: 'person', type: 'user' },
          { id: 2, name: 'event', type: 'relationship', relatedTable: 'invoices' },
        ],
      },
    ] as unknown as Tables
    const context = { locale: 'en-US', tables: roll }
    const labelled = pageRecordOf(
      { id: 1, person: 'u-1', event: 4, _display: { person: 'Ada Lovelace', event: 'Gala' } },
      'attendances',
      context
    )
    expect(labelled[RECORD_TEXT_KEY]).toEqual({
      person: 'Ada Lovelace',
      'person.name': 'Ada Lovelace',
      event: 'Gala',
    })
    const hidden = pageRecordOf(
      { id: 2, event: 4, _display: { event: 'Gala' } },
      'attendances',
      context
    )
    expect(hidden[RECORD_TEXT_KEY]).toEqual({ event: 'Gala' })
  })
})

const moreTypes = [
  {
    id: 2,
    name: 'deals',
    fields: [
      { id: 1, name: 'title', type: 'single-line-text' },
      { id: 2, name: 'discount', type: 'percentage', precision: 1 },
      { id: 3, name: 'won', type: 'checkbox' },
      {
        id: 4,
        name: 'stage',
        type: 'single-select',
        options: [
          { value: 'sent', label: 'Sent to client' },
          { value: 'won', label: '$t:stage.won' },
        ],
      },
      { id: 5, name: 'spent', type: 'duration', displayFormat: 'h:mm:ss' },
      { id: 6, name: 'closed_at', type: 'datetime' },
    ],
  },
] as unknown as Tables

const languages = {
  default: 'en',
  supported: [{ code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' }],
  translations: { en: { 'stage.won': 'Closed won' } },
} as unknown as Parameters<typeof recordTextFieldsOf>[2]['languages']

describe('recordTextFieldsOf', () => {
  test('plans every field that reads differently from what is stored, and nothing else', () => {
    const fields = recordTextFieldsOf(moreTypes, 'deals', { locale: 'en', languages })
    expect(Object.keys(fields ?? {}).sort()).toEqual(
      ['closed_at', 'discount', 'spent', 'stage', 'won'].sort()
    )
    expect(fields?.['discount']).toEqual({ format: 'percent', precision: 1 })
    expect(fields?.['won']).toEqual({ format: 'yes-no' })
    expect(fields?.['spent']).toEqual({ format: 'duration-clock', displayFormat: 'h:mm:ss' })
    // An option label written as a `$t:` key reaches the browser translated.
    expect(fields?.['stage']).toEqual({
      format: 'option',
      labels: { sent: 'Sent to client', won: 'Closed won' },
    })
    // A date-time carries the words this server writes between its date and time.
    expect(fields?.['closed_at']).toMatchObject({ format: 'datetime', glue: expect.any(String) })
  })

  test('answers nothing for an unknown table, or one that formats no field', () => {
    expect(recordTextFieldsOf(moreTypes, 'missing', { locale: 'en' })).toBeUndefined()
    const plain = [{ id: 3, name: 'notes', fields: [{ id: 1, name: 'body', type: 'long-text' }] }]
    expect(
      recordTextFieldsOf(plain as unknown as Tables, 'notes', { locale: 'en' })
    ).toBeUndefined()
  })
})

describe('formatRecordValue — the types a sentence formats', () => {
  test('a record-field with no format prints what page text prints', () => {
    const table = moreTypes[0]
    const binding = (fieldName: string) => ({ table, fieldName, locale: 'en-US', languages })
    expect(formatRecordValue(12.5, binding('discount'))).toBe('12.5%')
    expect(formatRecordValue(true, binding('won'))).toBe('Yes')
    expect(formatRecordValue('won', binding('stage'))).toBe('Closed won')
    expect(formatRecordValue(2525, binding('spent'))).toBe('0:42:05')
    expect(formatRecordValue('Acme', binding('title'))).toBeUndefined()
  })

  test("a duration column format reads a duration field's seconds, any other number as ms", () => {
    const table = moreTypes[0]
    expect(
      formatRecordValue(138, { table, fieldName: 'spent', format: 'duration', locale: 'en-US' })
    ).toBe('2 min 18 s')
    expect(
      formatRecordValue(1400, {
        table: undefined,
        fieldName: 'durationMs',
        format: 'duration',
        locale: 'fr-FR',
      })
    ).toBe('1,4 s')
  })

  test('a record value in a list of rows reads the same as a record-field', () => {
    const row = pageRecordOf({ stage: 'sent', won: false }, 'deals', {
      locale: 'en-US',
      tables: moreTypes,
    })
    expect(row[RECORD_TEXT_KEY]).toEqual({ stage: 'Sent to client', won: 'No' })
  })
})

/**
 * A SUM / AVG / MIN / MAX rollup over a `currency` field is money in that
 * field's currency on EVERY surface: the grid and `?format=display` print
 * `€42.50`, so a `record-field` with no format and a `$record.` token must too.
 */
describe('formatRecordValue — a rollup over money reads as money', () => {
  const shop = [
    {
      id: 1,
      name: 'orders',
      fields: [
        {
          id: 1,
          name: 'lines',
          type: 'relationship',
          relatedTable: 'order_lines',
          relationType: 'one-to-many',
          foreignKey: 'parent_order',
        },
        {
          id: 2,
          name: 'total_paid',
          type: 'rollup',
          relationshipField: 'lines',
          relatedField: 'amount',
          aggregation: 'sum',
        },
        {
          id: 3,
          name: 'line_count',
          type: 'rollup',
          relationshipField: 'lines',
          relatedField: 'amount',
          aggregation: 'COUNT',
        },
      ],
    },
    {
      id: 2,
      name: 'order_lines',
      fields: [{ id: 1, name: 'amount', type: 'currency', currency: 'EUR' }],
    },
  ] as unknown as Tables

  test('a record-field with no format prints the inherited currency', () => {
    const binding = { table: shop[0], fieldName: 'total_paid', locale: 'en-US', tables: shop }
    expect(formatRecordValue(42.5, binding)).toBe('€42.50')
  })

  test('a counting rollup over the same field prints as stored', () => {
    const binding = { table: shop[0], fieldName: 'line_count', locale: 'en-US', tables: shop }
    expect(formatRecordValue(3, binding)).toBeUndefined()
  })

  test('a page record carries the inherited currency text', () => {
    const row = pageRecordOf({ total_paid: 42.5, line_count: 1 }, 'orders', {
      locale: 'en-US',
      tables: shop,
    })
    expect(row[RECORD_TEXT_KEY]).toEqual({ total_paid: '€42.50' })
  })
})

describe('storedValueText — a value printed as stored', () => {
  test('separates the items of a list in the locale', () => {
    expect(storedValueText(['image/png', 'image/jpeg', 'application/pdf'], 'en-US')).toBe(
      'image/png, image/jpeg, application/pdf'
    )
    expect(storedValueText(['a', 'b'], 'fr-FR')).not.toBe('a,b')
    expect(storedValueText([], 'en-US')).toBe('')
  })

  test('prints a scalar verbatim and nothing for no value', () => {
    expect(storedValueText(42, 'en-US')).toBe('42')
    expect(storedValueText('plain', 'en-US')).toBe('plain')
    expect(storedValueText(null, 'en-US')).toBe('')
    expect(storedValueText(undefined, 'en-US')).toBe('')
  })

  test('falls back to a comma when the locale is not one Intl knows', () => {
    expect(storedValueText(['x', 'y'], 'not a locale!')).toBe('x, y')
  })
})
