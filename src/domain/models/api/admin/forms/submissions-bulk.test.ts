/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import {
  formsSubmissionsBulkRequestSchema,
  formsSubmissionsBulkResponseSchema,
  tooManyIdsErrorSchema,
} from './submissions-bulk'

const validAdminItem = {
  id: '11111111-2222-4333-8444-555555555555',
  formName: 'contact-us',
  submittedAt: '2026-05-09T10:00:00.000Z',
  status: 'received' as const,
  _admin: {
    lastModifiedBy: null,
    deletedAt: null,
  },
}

const uuid = (suffix: string) => `11111111-2222-4333-8444-${suffix.padStart(12, '0')}`

describe('formsSubmissionsBulkRequestSchema', () => {
  test('accepts a single-id request', () => {
    const result = decodeOrThrow(formsSubmissionsBulkRequestSchema)({ ids: [uuid('1')] })
    expect(result.ids).toHaveLength(1)
  })

  test('accepts a 100-id request (boundary)', () => {
    const ids = Array.from({ length: 100 }, (_, i) => uuid(String(i)))
    const result = decodeOrThrow(formsSubmissionsBulkRequestSchema)({ ids })
    expect(result.ids).toHaveLength(100)
  })

  test('rejects an empty ids array (zero is a client bug)', () => {
    expect(() => decodeOrThrow(formsSubmissionsBulkRequestSchema)({ ids: [] })).toThrow()
  })

  test('rejects a 101-id request (over the ADR-012 §3.4 ceiling)', () => {
    const ids = Array.from({ length: 101 }, (_, i) => uuid(String(i)))
    expect(() => decodeOrThrow(formsSubmissionsBulkRequestSchema)({ ids })).toThrow()
  })

  test('rejects ids that are not UUIDs', () => {
    expect(() =>
      decodeOrThrow(formsSubmissionsBulkRequestSchema)({ ids: ['not-a-uuid'] })
    ).toThrow()
  })
})

describe('formsSubmissionsBulkResponseSchema', () => {
  test('accepts an items-only response', () => {
    const result = decodeOrThrow(formsSubmissionsBulkResponseSchema)({ items: [validAdminItem] })
    expect(result.items).toHaveLength(1)
  })

  test('accepts an empty items array (every requested id dropped)', () => {
    const result = decodeOrThrow(formsSubmissionsBulkResponseSchema)({ items: [] })
    expect(result.items).toEqual([])
  })

  test('rejects a response missing items', () => {
    expect(() => decodeOrThrow(formsSubmissionsBulkResponseSchema)({})).toThrow()
  })

  test('rejects a response where an item fails the inner schema', () => {
    const broken = { ...validAdminItem, status: 'queued' }
    expect(() => decodeOrThrow(formsSubmissionsBulkResponseSchema)({ items: [broken] })).toThrow()
  })
})

describe('tooManyIdsErrorSchema', () => {
  test('accepts the literal "too-many-ids" code', () => {
    const result = decodeOrThrow(tooManyIdsErrorSchema)({ error: 'too-many-ids' })
    expect(result.error).toBe('too-many-ids')
  })

  test('rejects any other error code', () => {
    expect(() => decodeOrThrow(tooManyIdsErrorSchema)({ error: 'bad-request' })).toThrow()
  })
})
