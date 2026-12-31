/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { decodeOrThrow, decodeSafe } from '@/domain/kernel/config-parsing/decode'
import {
  MUTATION_ID_MAX_LENGTH,
  WRITE_RECEIPT_MAX_BYTES,
  WRITE_RECEIPT_MAX_IDS,
  generationFloorHeaderSchema,
  mutationIdSchema,
  readSetHeaderSchema,
  writeReceiptHeaderSchema,
  writeReceiptSchema,
} from './write-receipt'

describe('mutationIdSchema', () => {
  test('accepts a UUID, a base64url token and a 64-character id', () => {
    const accepted = [
      '2f1c9a0e-7b3d-4c55-9e21-8d0f6a4b7c12',
      'm_01JD8ZK4T7Q2XW9V3N6B5C4R1A',
      'a'.repeat(MUTATION_ID_MAX_LENGTH),
      'x',
    ]
    accepted.forEach((id) => expect(decodeSafe(mutationIdSchema)(id).success).toBe(true))
  })

  test('refuses an empty id, one over 64 characters and any other character', () => {
    const refused = [
      '',
      'a'.repeat(MUTATION_ID_MAX_LENGTH + 1),
      'with space',
      'two, values',
      'tab\there',
      'dot.ted',
      'slash/ed',
      'accentué',
      '<script>',
    ]
    refused.forEach((id) => expect(decodeSafe(mutationIdSchema)(id).success).toBe(false))
  })
})

describe('writeReceiptHeaderSchema', () => {
  test('decodes a receipt with ids, a table-only entry and the pending mark', () => {
    const receipt = decodeOrThrow(writeReceiptHeaderSchema)(
      '{"tables":[{"table":"orders","generation":12,"ids":["41","42"]},{"table":"stock","generation":3}],"pending":true}'
    )
    expect(receipt.tables).toEqual([
      { table: 'orders', generation: 12, ids: ['41', '42'] },
      { table: 'stock', generation: 3 },
    ])
    expect(receipt.pending).toBe(true)
    expect(receipt.incomplete).toBeUndefined()
  })

  test('decodes an empty receipt: the write changed nothing the caller may read', () => {
    expect(decodeOrThrow(writeReceiptHeaderSchema)('{"tables":[]}').tables).toEqual([])
  })

  test('refuses a negative or fractional generation and an empty table name', () => {
    const refused = [
      '{"tables":[{"table":"orders","generation":-1}]}',
      '{"tables":[{"table":"orders","generation":1.5}]}',
      '{"tables":[{"table":"","generation":1}]}',
      '{"tables":[{"table":"orders"}]}',
      '{"tables":"orders"}',
      '{"tables":[],"pending":false}',
      'not json',
    ]
    refused.forEach((value) =>
      expect(decodeSafe(writeReceiptHeaderSchema)(value).success).toBe(false)
    )
  })

  test('the bounds are 100 ids and 4,096 bytes', () => {
    expect(WRITE_RECEIPT_MAX_IDS).toBe(100)
    expect(WRITE_RECEIPT_MAX_BYTES).toBe(4096)
  })

  test('a receipt of 100 ids of a table fits within the byte bound', () => {
    const ids = Array.from({ length: WRITE_RECEIPT_MAX_IDS }, (_, i) => String(100_000 + i))
    const value = JSON.stringify({ tables: [{ table: 'orders', generation: 9, ids }] })
    expect(new TextEncoder().encode(value).length).toBeLessThanOrEqual(WRITE_RECEIPT_MAX_BYTES)
    expect(decodeSafe(writeReceiptSchema)(JSON.parse(value)).success).toBe(true)
  })

  test('decodes an entry naming the rows the caller can no longer read', () => {
    const receipt = decodeOrThrow(writeReceiptHeaderSchema)(
      '{"tables":[{"table":"notes","generation":4,"ids":["41","42"],"gone":["41"]}]}'
    )
    expect(receipt.tables).toEqual([
      { table: 'notes', generation: 4, ids: ['41', '42'], gone: ['41'] },
    ])
  })

  test('refuses gone ids that are not strings', () => {
    expect(
      decodeSafe(writeReceiptHeaderSchema)(
        '{"tables":[{"table":"notes","generation":4,"ids":["41"],"gone":[41]}]}'
      ).success
    ).toBe(false)
  })
})

describe('readSetHeaderSchema', () => {
  test('decodes the tables a run read, with their generations', () => {
    expect(
      decodeOrThrow(readSetHeaderSchema)(
        '{"tables":[{"table":"deals","generation":7},{"table":"stock","generation":0}]}'
      ).tables
    ).toEqual([
      { table: 'deals', generation: 7 },
      { table: 'stock', generation: 0 },
    ])
  })

  test('refuses an entry without its generation', () => {
    expect(decodeSafe(readSetHeaderSchema)('{"tables":[{"table":"deals"}]}').success).toBe(false)
  })
})

describe('generationFloorHeaderSchema', () => {
  test('decodes a map of table to generation', () => {
    expect(decodeOrThrow(generationFloorHeaderSchema)('{"orders":12,"stock":3}')).toEqual({
      orders: 12,
      stock: 3,
    })
  })

  test('does not decode a malformed floor, which the server then ignores', () => {
    const malformed = ['{"orders":-1}', '{"orders":"12"}', 'orders=12', '[12]']
    malformed.forEach((value) =>
      expect(decodeSafe(generationFloorHeaderSchema)(value).success).toBe(false)
    )
  })
})
