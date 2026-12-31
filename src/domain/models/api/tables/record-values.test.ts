/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { recordSchema } from '@/domain/models/api/tables/tables'
import {
  embeddedRecordSchema,
  expandedRecordsSchema,
  fieldValueSchema,
  formattedFieldValueSchema,
} from './record-values'

const customer = {
  id: '3',
  fields: { name: 'Atelier Nord', visibility: 'team' },
  createdAt: '2026-11-16T09:00:00.000Z',
  updatedAt: '2026-11-16T09:00:00.000Z',
}

describe('field value schemas', () => {
  test('a field value is a scalar, null, a list or an object', () => {
    for (const value of ['a', 1, true, null, ['x'], { a: 1 }]) {
      expect(decodeOrThrow(fieldValueSchema)(value)).toEqual(value)
    }
  })

  test('a formatted value also takes a value with its display form', () => {
    const formatted = { value: 1260, displayValue: '1 260,00 €' }
    expect(decodeOrThrow(formattedFieldValueSchema)(formatted)).toEqual(formatted)
  })
})

describe('embeddedRecordSchema', () => {
  test('keeps the id, the fields, the authorship and the timestamps', () => {
    const embedded = { ...customer, createdBy: 'user-1' }
    expect(decodeOrThrow(embeddedRecordSchema)(embedded)).toEqual(embedded)
  })

  test('strips any `_` block, so an expansion is one level deep', () => {
    const decoded = decodeOrThrow(embeddedRecordSchema)({
      ...customer,
      _display: { owner: 'Inès' },
      _expanded: { orders: [] },
    })
    expect(decoded).toEqual(customer)
  })
})

describe('expandedRecordsSchema', () => {
  test('takes a record, null or a list per field', () => {
    const block = { customer, referrer: null, tags: [customer], lines: [] }
    expect(decodeOrThrow(expandedRecordsSchema)(block)).toEqual(block)
  })

  test('refuses a value that is no record', () => {
    expect(() => decodeOrThrow(expandedRecordsSchema)({ customer: 'Atelier Nord' })).toThrow()
  })

  test('is kept on a record at the route boundary', () => {
    const record = { ...customer, id: '7', _expanded: { customer } }
    expect(decodeOrThrow(recordSchema)(record)._expanded).toEqual({ customer })
  })
})
