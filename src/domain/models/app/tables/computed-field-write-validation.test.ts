/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  findComputedFieldWrites,
  findWritableComputedFieldWrites,
  readonlyFieldWriteMessage,
} from './computed-field-write-validation'
import type { App } from '@/domain/models/app'

const INVOICE_FIELDS = [
  { name: 'note', type: 'single-line-text' },
  { name: 'invoice_number', type: 'autonumber' },
  { name: 'amount', type: 'decimal' },
  { name: 'amount_with_tax', type: 'formula' },
  { name: 'outstanding', type: 'rollup' },
  { name: 'line_count', type: 'count' },
  { name: 'client_name', type: 'lookup' },
  { name: 'created_on', type: 'created-at' },
] as const

describe('findComputedFieldWrites', () => {
  test('names nothing for a write of ordinary fields only', () => {
    expect(findComputedFieldWrites(INVOICE_FIELDS, [{ note: 'Paid', amount: 10 }])).toEqual([])
  })

  test('names each computed type the write carries', () => {
    const payload = {
      invoice_number: 4,
      amount_with_tax: 0,
      outstanding: 0,
      line_count: 1,
      client_name: 'x',
    }
    expect(findComputedFieldWrites(INVOICE_FIELDS, [payload])).toEqual([
      'invoice_number',
      'amount_with_tax',
      'outstanding',
      'line_count',
      'client_name',
    ])
  })

  test('orders the names by the table, not by the payload', () => {
    const payload = { amount_with_tax: 108, amount: 90, invoice_number: 4200 }
    expect(findComputedFieldWrites(INVOICE_FIELDS, [payload])).toEqual([
      'invoice_number',
      'amount_with_tax',
    ])
  })

  test('counts a clear (null) as a write', () => {
    expect(findComputedFieldWrites(INVOICE_FIELDS, [{ outstanding: null }])).toEqual([
      'outstanding',
    ])
  })

  test('reads every payload of a batch, naming each field once', () => {
    const payloads = [{ note: 'a' }, { invoice_number: 77 }, { invoice_number: 78 }]
    expect(findComputedFieldWrites(INVOICE_FIELDS, payloads)).toEqual(['invoice_number'])
  })

  test('leaves system-stamped types to their own rules', () => {
    expect(findComputedFieldWrites(INVOICE_FIELDS, [{ created_on: '2026-01-01' }])).toEqual([])
  })

  test('ignores inherited keys and an unknown table', () => {
    expect(findComputedFieldWrites([{ name: 'constructor', type: 'formula' }], [{}])).toEqual([])
    expect(findComputedFieldWrites(undefined, [{ invoice_number: 1 }])).toEqual([])
  })
})

describe('findWritableComputedFieldWrites', () => {
  const app = {
    name: 'billing',
    tables: [
      {
        id: 1,
        name: 'invoices',
        fields: [
          { id: 1, name: 'note', type: 'single-line-text' },
          { id: 2, name: 'invoice_number', type: 'autonumber' },
          { id: 3, name: 'margin', type: 'formula', formula: '1' },
        ],
        permissions: { fields: [{ field: 'margin', read: ['admin'] }] },
      },
    ],
  } as unknown as App
  const payload = { invoice_number: 4, margin: 0, note: 'x' }

  test('names every computed field to a writer who owns them all', () => {
    expect(
      findWritableComputedFieldWrites(app, 'invoices', { role: 'admin', groups: [] }, [payload])
    ).toEqual(['invoice_number', 'margin'])
  })

  test('leaves a computed field the writer may not read to the field write rule', () => {
    expect(
      findWritableComputedFieldWrites(app, 'invoices', { role: 'member', groups: [] }, [payload])
    ).toEqual(['invoice_number'])
  })

  test('names nothing on a table the app does not declare', () => {
    expect(
      findWritableComputedFieldWrites(app, 'missing', { role: 'admin', groups: [] }, [payload])
    ).toEqual([])
  })

  test('never names a computed field the writer may write but not read', () => {
    const granted = {
      ...app,
      tables: app.tables?.map((table) => ({
        ...table,
        permissions: { fields: [{ field: 'margin', read: ['admin'], write: ['member'] }] },
      })),
    } as unknown as App
    expect(
      findWritableComputedFieldWrites(granted, 'invoices', { role: 'member', groups: [] }, [
        payload,
      ])
    ).toEqual(['invoice_number'])
  })
})

describe('readonlyFieldWriteMessage', () => {
  test('names the field', () => {
    expect(readonlyFieldWriteMessage('invoice_number')).toBe(
      "Cannot write to readonly field 'invoice_number'"
    )
  })
})
