/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { decodeOrThrow, decodeSafe } from '@/domain/kernel/config-parsing/decode'
import {
  BATCH_READS_MAX_ENTRIES,
  batchReadsRequestSchema,
  batchReadsResponseSchema,
} from './batch-reads'

const read = (key: string, path = '/api/tables/deals/aggregate') => ({ key, path })

/** One list read whose `filter` is `value`. */
const entry = (value: string | readonly string[]) => ({
  reads: [{ key: 'long', path: '/api/tables/deals/records', query: { filter: value } }],
})

describe('batchReadsRequestSchema', () => {
  test('accepts reads with and without a query, a repeated parameter as a list', () => {
    const decoded = decodeOrThrow(batchReadsRequestSchema)({
      reads: [
        read('count'),
        {
          key: 'won',
          path: '/api/tables/deals/records',
          query: { limit: '25', sort: ['stage', '-value'] },
        },
      ],
    })
    expect(decoded.reads).toHaveLength(2)
    expect(decoded.reads[1]?.query?.['sort']).toEqual(['stage', '-value'])
  })

  test(`accepts ${String(BATCH_READS_MAX_ENTRIES)} reads and refuses one more`, () => {
    const reads = Array.from({ length: BATCH_READS_MAX_ENTRIES }, (_, i) =>
      read(`read-${String(i)}`)
    )
    expect(decodeSafe(batchReadsRequestSchema)({ reads }).success).toBe(true)
    expect(
      decodeSafe(batchReadsRequestSchema)({ reads: [...reads, read('one-too-many')] }).success
    ).toBe(false)
  })

  test('refuses an empty batch, a read without a key or a path, and two reads with one key', () => {
    expect(decodeSafe(batchReadsRequestSchema)({ reads: [] }).success).toBe(false)
    expect(
      decodeSafe(batchReadsRequestSchema)({ reads: [{ path: '/api/tables/deals/records' }] })
        .success
    ).toBe(false)
    expect(decodeSafe(batchReadsRequestSchema)({ reads: [{ key: 'count' }] }).success).toBe(false)
    expect(
      decodeSafe(batchReadsRequestSchema)({ reads: [read('same'), read('same')] }).success
    ).toBe(false)
  })

  test('refuses a whole batch whose query value is longer than a GET carries, alone or in a list', () => {
    expect(decodeSafe(batchReadsRequestSchema)(entry('x'.repeat(8192))).success).toBe(true)
    expect(decodeSafe(batchReadsRequestSchema)(entry('x'.repeat(8193))).success).toBe(false)
    expect(decodeSafe(batchReadsRequestSchema)(entry(['stage', 'x'.repeat(8193)])).success).toBe(
      false
    )
  })

  test('refuses a query value that is neither a text nor a list of texts', () => {
    expect(
      decodeSafe(batchReadsRequestSchema)({
        reads: [{ key: 'count', path: '/api/tables/deals/records', query: { limit: 25 } }],
      }).success
    ).toBe(false)
  })
})

describe('batchReadsResponseSchema', () => {
  test('carries each answer with the GET status and body, a refusal included', () => {
    const decoded = decodeOrThrow(batchReadsResponseSchema)({
      answers: [
        { key: 'count', status: 200, body: { aggregations: { count: 250 } } },
        { key: 'payroll', status: 404, body: { success: false, message: 'Resource not found' } },
      ],
    })
    expect(decoded.answers.map((answer) => answer.status)).toEqual([200, 404])
  })

  test('refuses an answer whose status is not an HTTP status', () => {
    expect(
      decodeSafe(batchReadsResponseSchema)({ answers: [{ key: 'count', status: 42, body: {} }] })
        .success
    ).toBe(false)
  })
})
