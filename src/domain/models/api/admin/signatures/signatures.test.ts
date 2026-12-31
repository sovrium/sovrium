/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import {
  adminSignatureRequestRowSchema,
  adminSignatureRequestsQuerySchema,
  adminSignatureRequestsResponseSchema,
} from './signatures'

const ADA_SENT = {
  id: '3f2b6a1e-8c4d-4e5f-9a0b-1c2d3e4f5a6b',
  flow: 'employment_contract',
  table: 'contracts',
  recordId: '12',
  record: 'contracts · 12',
  status: 'sent',
  signers: 'Ada Lovelace: sent · Grace Hopper: waiting',
  sentAt: '2026-11-02T10:00:00Z',
} as const

describe('adminSignatureRequestsResponseSchema', () => {
  test('lists an open request with no end and no retention date yet', () => {
    const list = Schema.decodeSync(adminSignatureRequestsResponseSchema)({
      requests: [ADA_SENT],
      query: null,
    })
    expect(list.requests[0]?.signers).toBe('Ada Lovelace: sent · Grace Hopper: waiting')
    expect(list.requests[0]?.endedAt).toBeUndefined()
    expect(list.requests[0]?.keepUntil).toBeUndefined()
  })

  test('lists a completed request with its end and the date its evidence is kept until', () => {
    const list = Schema.decodeSync(adminSignatureRequestsResponseSchema)({
      requests: [
        {
          ...ADA_SENT,
          status: 'completed',
          signers: 'Ada Lovelace: signed · Grace Hopper: signed',
          endedAt: '2026-11-03T09:00:00Z',
          keepUntil: '2032-11-03T09:00:00Z',
        },
      ],
      query: 'ada',
    })
    expect(list.requests[0]?.status).toBe('completed')
    expect(list.query).toBe('ada')
  })

  test('refuses a status the engine never writes', () => {
    expect(() =>
      Schema.decodeUnknownSync(adminSignatureRequestsResponseSchema)({
        requests: [{ ...ADA_SENT, status: 'pending' }],
      })
    ).toThrow()
  })

  test('a row has no place for an address, a token, a digest, a code or a salt', () => {
    const keys = Object.keys(adminSignatureRequestRowSchema.fields)
    expect(keys.toSorted()).toEqual(
      [
        'endedAt',
        'flow',
        'id',
        'keepUntil',
        'record',
        'recordId',
        'sentAt',
        'signers',
        'status',
        'table',
      ].toSorted()
    )
    for (const key of keys) {
      expect(key).not.toMatch(/email|phone|token|hash|digest|code|salt|secret|address/i)
    }
  })

  test('an extra key a handler might pass through never reaches the encoded row', () => {
    const encoded = Schema.encodeUnknownSync(adminSignatureRequestRowSchema)({
      ...ADA_SENT,
      documentHash: 'a'.repeat(64),
    })
    expect(Object.keys(encoded)).not.toContain('documentHash')
  })
})

describe('adminSignatureRequestsQuerySchema', () => {
  test('trims the search term, and a blank one means no search', () => {
    const decode = Schema.decodeUnknownSync(adminSignatureRequestsQuerySchema)
    expect(decode({ q: '  Grace  ' }).q).toBe('Grace')
    expect(decode({ q: '   ' }).q).toBeUndefined()
    expect(decode({}).q).toBeUndefined()
  })

  test('refuses a term over 200 characters rather than truncating it', () => {
    expect(() =>
      Schema.decodeSync(adminSignatureRequestsQuerySchema)({ q: 'x'.repeat(201) })
    ).toThrow()
  })
})
