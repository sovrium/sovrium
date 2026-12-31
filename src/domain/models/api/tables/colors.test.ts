/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import {
  cellColorsSchema,
  cellColorsWriteSchema,
  cellTextColorsSchema,
  cellTextColorsWriteSchema,
  recordColorsSchema,
} from './colors'
import { batchUpdateRecordsRequestSchema, updateRecordRequestSchema } from './records'
import { recordSchema } from './tables'

describe('record colour wire schemas', () => {
  test('a record carries its resolved colours and its hand colours', () => {
    const record = {
      id: '7',
      fields: { amount: 12_000 },
      createdAt: '2026-11-12T09:00:00.000Z',
      updatedAt: '2026-11-12T09:00:00.000Z',
      _colors: { row: '#bbf7d0', cells: { amount: '#16a34a' } },
      _cellColors: { note: '#fde68a' },
    }
    expect(Schema.decodeResult(recordSchema)(record)._tag).toBe('Success')
  })

  test('a read colour is #rrggbb only', () => {
    expect(Schema.decodeResult(cellColorsSchema)({ note: '#fde68a' })._tag).toBe('Success')
    expect(Schema.decodeResult(cellColorsSchema)({ note: 'yellow' })._tag).toBe('Failure')
    expect(Schema.decodeResult(recordColorsSchema)({ row: '#fff' })._tag).toBe('Failure')
  })

  test('a write sets a colour or clears it with null', () => {
    expect(Schema.decodeResult(cellColorsWriteSchema)({ amount: '#fde68a', note: null })._tag).toBe(
      'Success'
    )
    expect(Schema.decodeResult(cellColorsWriteSchema)({ amount: 'red' })._tag).toBe('Failure')
  })

  test('an update carries cellColors in the canonical body and lifts it from a flat one', () => {
    const decode = Schema.decodeUnknownSync(updateRecordRequestSchema)
    expect(decode({ fields: {}, cellColors: { amount: '#fde68a' } })).toEqual({
      fields: {},
      cellColors: { amount: '#fde68a' },
    })
    expect(decode({ note: 'checked', cellColors: { amount: null } })).toEqual({
      fields: { note: 'checked' },
      cellColors: { amount: null },
    })
  })

  test('each entry of a batch update carries its own cellColors', () => {
    const decoded = Schema.decodeSync(batchUpdateRecordsRequestSchema)({
      records: [
        { id: 1, cellColors: { amount: '#fde68a' } },
        { id: 2, cellColors: { amount: '#fde68a' } },
      ],
    })
    expect(decoded.records.map((entry) => entry.cellColors)).toEqual([
      { amount: '#fde68a' },
      { amount: '#fde68a' },
    ])
  })

  test('a record carries the text colours set by hand beside its fills', () => {
    const record = {
      id: '7',
      fields: { amount: 12_000 },
      createdAt: '2026-11-12T09:00:00.000Z',
      updatedAt: '2026-11-12T09:00:00.000Z',
      _cellColors: { note: '#fde68a' },
      _cellTextColors: { note: '#b91c1c' },
    }
    expect(Schema.decodeResult(recordSchema)(record)._tag).toBe('Success')
    expect(Schema.decodeResult(cellTextColorsSchema)({ note: 'red' })._tag).toBe('Failure')
  })

  test('a text colour is set with #rrggbb or cleared with null', () => {
    expect(
      Schema.decodeResult(cellTextColorsWriteSchema)({ amount: '#b91c1c', note: null })._tag
    ).toBe('Success')
    expect(Schema.decodeResult(cellTextColorsWriteSchema)({ amount: '#b91c1' })._tag).toBe(
      'Failure'
    )
  })

  test('an update and each batch entry carry cellTextColors, lifted from a flat body too', () => {
    const decode = Schema.decodeUnknownSync(updateRecordRequestSchema)
    expect(decode({ note: 'checked', cellTextColors: { amount: '#b91c1c' } })).toEqual({
      fields: { note: 'checked' },
      cellTextColors: { amount: '#b91c1c' },
    })
    const batch = Schema.decodeSync(batchUpdateRecordsRequestSchema)({
      records: [{ id: 1, cellTextColors: { amount: null } }],
    })
    expect(batch.records.map((entry) => entry.cellTextColors)).toEqual([{ amount: null }])
  })
})
