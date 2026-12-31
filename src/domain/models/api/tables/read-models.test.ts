/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import {
  READ_MODEL_RESERVED_QUERY_NAMES,
  readModelParamErrorSchema,
  readModelQuerySchema,
  readModelResponseSchema,
} from './read-models'

describe('readModelResponseSchema', () => {
  test('accepts rows with nested links and a pagination block', () => {
    // GIVEN: one page of two clients, each with its unpaid total and invoices
    const answer = {
      rows: [
        { id: 1, name: 'Northwind', unpaid_total: 4200, invoices: [{ number: 'F-031' }] },
        { id: 2, name: 'Umbra', unpaid_total: 0, invoices: [] },
      ],
      pagination: {
        page: 1,
        limit: 20,
        offset: 0,
        total: 2,
        totalPages: 1,
        hasNextPage: false,
        hasPreviousPage: false,
      },
    }

    // WHEN / THEN
    expect(Schema.decodeSync(readModelResponseSchema)(answer)).toEqual(answer)
  })

  test('refuses an answer without pagination', () => {
    expect(() => Schema.decodeUnknownSync(readModelResponseSchema)({ rows: [] })).toThrow()
  })
})

describe('readModelQuerySchema', () => {
  test('accepts the engine parameters, all optional', () => {
    expect(Schema.decodeSync(readModelQuerySchema)({})).toEqual({})
    expect(
      Schema.decodeSync(readModelQuerySchema)({
        limit: '10',
        offset: '10',
        sort: 'name:asc',
      })
    ).toEqual({ limit: '10', offset: '10', sort: 'name:asc' })
  })

  test('reserves exactly limit, offset and sort', () => {
    expect([...READ_MODEL_RESERVED_QUERY_NAMES]).toEqual(['limit', 'offset', 'sort'])
  })
})

describe('readModelParamErrorSchema', () => {
  test('names the param refused', () => {
    const body = { error: 'The param "from" must be a date, such as 2026-01-31', param: 'from' }
    expect(Schema.decodeSync(readModelParamErrorSchema)(body)).toEqual(body)
  })
})
