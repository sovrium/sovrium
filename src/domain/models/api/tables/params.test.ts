/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Result, Schema } from 'effect'
import { decodeSafe } from '@/domain/kernel/config-parsing/decode'
import {
  commentBodySchema,
  commentIdParamSchema,
  listRecordsQuerySchema,
  recordIdParamSchema,
  viewRecordsQuerySchema,
  tableIdParamSchema,
  viewIdParamSchema,
} from './params'

/** Whether `schema` decodes `input`. */
const decodes = <A, I>(schema: Schema.Codec<A, I, never, never>, input: unknown): boolean =>
  Result.isSuccess(Schema.decodeUnknownResult(schema)(input))

describe('Path Parameter Schemas', () => {
  test('tableIdParamSchema accepts valid table ID', () => {
    const result = decodeSafe(tableIdParamSchema)({ tableId: 'tbl_123' })
    expect(result.success).toBe(true)
  })

  test('tableIdParamSchema rejects missing tableId', () => {
    const result = decodeSafe(tableIdParamSchema)({})
    expect(result.success).toBe(false)
  })

  test('recordIdParamSchema accepts valid table and record IDs', () => {
    const result = decodeSafe(recordIdParamSchema)({ tableId: 'tbl_1', recordId: 'rec_1' })
    expect(result.success).toBe(true)
  })

  test('recordIdParamSchema rejects missing recordId', () => {
    const result = decodeSafe(recordIdParamSchema)({ tableId: 'tbl_1' })
    expect(result.success).toBe(false)
  })

  test('commentIdParamSchema accepts all three IDs', () => {
    const result = decodeSafe(commentIdParamSchema)({
      tableId: 'tbl_1',
      recordId: 'rec_1',
      commentId: 'cmt_1',
    })
    expect(result.success).toBe(true)
  })

  test('viewIdParamSchema accepts table and view IDs', () => {
    const result = decodeSafe(viewIdParamSchema)({ tableId: 'tbl_1', viewId: 'view_1' })
    expect(result.success).toBe(true)
  })
})

describe('Query Parameter Schemas', () => {
  test('listRecordsQuerySchema accepts all optional params', () => {
    expect(
      decodes(listRecordsQuerySchema, {
        page: '1',
        limit: '10',
        sort: 'name',
        order: 'asc',
        format: 'display',
      })
    ).toBe(true)
  })

  test('listRecordsQuerySchema accepts a language code and the every-language wildcard', () => {
    expect(decodes(listRecordsQuerySchema, { lang: 'fr' })).toBe(true)
    expect(decodes(listRecordsQuerySchema, { lang: '*' })).toBe(true)
  })

  test('listRecordsQuerySchema takes one organisation, or the erased ones, and a view neither', () => {
    expect(decodes(listRecordsQuerySchema, { organization: 'org_7f2c' })).toBe(true)
    expect(decodes(listRecordsQuerySchema, { organization: 'erased' })).toBe(true)
    expect(Object.keys(listRecordsQuerySchema.fields)).toContain('organization')
    expect(Object.keys(viewRecordsQuerySchema.fields)).not.toContain('organization')
  })

  test('listRecordsQuerySchema takes a name to look up, and a view does not', () => {
    expect(decodes(listRecordsQuerySchema, { named: 'name:Nordic Timber' })).toBe(true)
    expect(Object.keys(listRecordsQuerySchema.fields)).toContain('named')
    expect(Object.keys(viewRecordsQuerySchema.fields)).not.toContain('named')
  })

  test('listRecordsQuerySchema accepts empty object', () => {
    expect(decodes(listRecordsQuerySchema, {})).toBe(true)
  })

  test('listRecordsQuerySchema rejects invalid order', () => {
    expect(decodes(listRecordsQuerySchema, { order: 'random' })).toBe(false)
  })

  test('listRecordsQuerySchema rejects invalid format', () => {
    expect(decodes(listRecordsQuerySchema, { format: 'xml' })).toBe(false)
  })
})

describe('Comment Body Schema', () => {
  test('commentBodySchema accepts valid content', () => {
    expect(decodes(commentBodySchema, { content: 'Hello world' })).toBe(true)
  })

  test('commentBodySchema rejects empty content', () => {
    expect(decodes(commentBodySchema, { content: '' })).toBe(false)
  })

  test('commentBodySchema rejects content exceeding 10000 chars', () => {
    expect(decodes(commentBodySchema, { content: 'a'.repeat(10_001) })).toBe(false)
  })
})

describe('listRecordsQuerySchema — the filter grammar it documents', () => {
  test('the filter parameter names every operator, between included', () => {
    const description = JSON.stringify(Schema.toJsonSchemaDocument(listRecordsQuerySchema))
    for (const operator of ['contains', 'startsWith', 'between', 'isEmpty', 'isNotEmpty']) {
      expect(description).toContain(operator)
    }
  })
})
