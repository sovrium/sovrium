/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { decodeOrThrow, decodeSafe } from '@/domain/kernel/config-parsing/decode'
import {
  auditLogEntrySchema,
  auditLogQuerySchema,
  auditLogListResponseSchema,
  auditResultSchema,
  auditTransportSchema,
} from './entry'

describe('auditResultSchema', () => {
  test('accepts the canonical "success" and "failure" literals', () => {
    expect(decodeOrThrow(auditResultSchema)('success')).toBe('success')
    expect(decodeOrThrow(auditResultSchema)('failure')).toBe('failure')
  })

  test('rejects any other string', () => {
    expect(decodeSafe(auditResultSchema)('pending').success).toBe(false)
    expect(decodeSafe(auditResultSchema)('').success).toBe(false)
  })
})

describe('auditTransportSchema', () => {
  test('accepts every transport ("canal") in the closed enum', () => {
    for (const transport of ['config-file', 'env', 'api', 'mcp', 'restore'] as const) {
      expect(decodeOrThrow(auditTransportSchema)(transport)).toBe(transport)
    }
  })

  test('rejects a transport outside the closed enum', () => {
    expect(decodeSafe(auditTransportSchema)('web').success).toBe(false)
    expect(decodeSafe(auditTransportSchema)('').success).toBe(false)
  })
})

describe('auditLogEntrySchema', () => {
  const validEntry = {
    id: '00000000-0000-4000-8000-000000000001',
    timestamp: '2026-05-24T12:00:00.000Z',
    action: 'bucket.list.queried',
    actor: {
      id: 'user-1',
      type: 'user' as const,
      role: 'admin' as const,
      email: 'admin@example.com',
    },
    resource: { type: 'bucket', id: 'bucket-1' },
    severity: 'info' as const,
    result: 'success' as const,
    transport: 'api' as const,
  }

  test('parses a well-formed entry', () => {
    expect(decodeOrThrow(auditLogEntrySchema)(validEntry)).toEqual(validEntry)
  })

  test('rejects a missing id', () => {
    const { id: _id, ...rest } = validEntry
    expect(decodeSafe(auditLogEntrySchema)(rest).success).toBe(false)
  })

  test('rejects a missing transport (the first-class canal field)', () => {
    const { transport: _transport, ...rest } = validEntry
    expect(decodeSafe(auditLogEntrySchema)(rest).success).toBe(false)
  })

  test('rejects a transport outside the closed canal enum', () => {
    expect(decodeSafe(auditLogEntrySchema)({ ...validEntry, transport: 'web' }).success).toBe(false)
  })

  test('rejects a non-ISO timestamp', () => {
    expect(decodeSafe(auditLogEntrySchema)({ ...validEntry, timestamp: 'yesterday' }).success).toBe(
      false
    )
  })
})

describe('auditLogQuerySchema', () => {
  test('applies the default limit of 50 when omitted', () => {
    const parsed = decodeOrThrow(auditLogQuerySchema)({})
    expect(parsed.limit).toBe(50)
  })

  test('coerces a string limit to a number', () => {
    const parsed = decodeOrThrow(auditLogQuerySchema)({ limit: '25' })
    expect(parsed.limit).toBe(25)
  })

  test('rejects a limit above 200', () => {
    expect(decodeSafe(auditLogQuerySchema)({ limit: 500 }).success).toBe(false)
  })

  test('rejects a limit below 1', () => {
    expect(decodeSafe(auditLogQuerySchema)({ limit: 0 }).success).toBe(false)
  })

  test('passes optional filter fields through unchanged', () => {
    const parsed = decodeOrThrow(auditLogQuerySchema)({
      actorId: 'user-1',
      action: 'bucket.list.queried',
      resourceType: 'bucket',
    })
    expect(parsed.actorId).toBe('user-1')
    expect(parsed.action).toBe('bucket.list.queried')
    expect(parsed.resourceType).toBe('bucket')
  })

  test('accepts a transport ("canal") filter', () => {
    const parsed = decodeOrThrow(auditLogQuerySchema)({ transport: 'config-file' })
    expect(parsed.transport).toBe('config-file')
  })

  test('rejects a transport filter outside the closed enum', () => {
    expect(decodeSafe(auditLogQuerySchema)({ transport: 'web' }).success).toBe(false)
  })

  test('reads a search term trimmed, and a blank one as no search', () => {
    expect(decodeOrThrow(auditLogQuerySchema)({ q: '  camille  ' }).q).toBe('camille')
    expect(decodeOrThrow(auditLogQuerySchema)({ q: '   ' }).q).toBeUndefined()
  })

  test('accepts a period as calendar days or date-times, and refuses one that is neither', () => {
    const parsed = decodeOrThrow(auditLogQuerySchema)({
      from: '2026-09-01',
      to: '2026-09-02T00:00:00.000Z',
    })
    expect(parsed.from).toBe('2026-09-01')
    expect(parsed.to).toBe('2026-09-02T00:00:00.000Z')
    expect(decodeSafe(auditLogQuerySchema)({ from: 'last tuesday' }).success).toBe(false)
  })
})

describe('auditLogListResponseSchema', () => {
  test('parses an empty page with a null cursor (end-of-stream)', () => {
    const parsed = decodeOrThrow(auditLogListResponseSchema)({ items: [], nextCursor: null })
    expect(parsed.items).toEqual([])
    expect(parsed.nextCursor).toBeNull()
  })

  test('echoes the applied search term, null when none was applied', () => {
    const page = { items: [], nextCursor: null }
    expect(decodeOrThrow(auditLogListResponseSchema)({ ...page, appliedQuery: 'inv' })).toEqual({
      ...page,
      appliedQuery: 'inv',
    })
    expect(
      decodeOrThrow(auditLogListResponseSchema)({ ...page, appliedQuery: null }).appliedQuery
    ).toBeNull()
  })

  test('rejects a missing nextCursor field', () => {
    expect(decodeSafe(auditLogListResponseSchema)({ items: [] }).success).toBe(false)
  })
})

describe('auditLogQuerySchema.reads', () => {
  test('absent leaves the reads in, as the trail has always answered', () => {
    expect(decodeOrThrow(auditLogQuerySchema)({}).reads).toBeUndefined()
  })

  test('takes exactly true or false', () => {
    expect(decodeOrThrow(auditLogQuerySchema)({ reads: 'false' }).reads).toBe('false')
    expect(decodeOrThrow(auditLogQuerySchema)({ reads: 'true' }).reads).toBe('true')
  })

  test('refuses any other value rather than ignoring it', () => {
    expect(decodeSafe(auditLogQuerySchema)({ reads: 'no' }).success).toBe(false)
    expect(decodeSafe(auditLogQuerySchema)({ reads: '1' }).success).toBe(false)
  })
})

describe('auditLogQuerySchema.format', () => {
  test('absent answers the JSON page', () => {
    expect(decodeOrThrow(auditLogQuerySchema)({}).format).toBeUndefined()
  })

  test('takes csv beside the filters, cursor and limit still decoding', () => {
    const query = decodeOrThrow(auditLogQuerySchema)({
      format: 'csv',
      actorId: 'user-camille',
      action: 'table.record.updated',
      from: '2026-09-02',
      to: '2026-09-02',
      limit: '5',
      cursor: 'ignored',
    })
    expect(query.format).toBe('csv')
    expect(query.actorId).toBe('user-camille')
    expect(query.limit).toBe(5)
  })

  test('refuses any other format rather than answering JSON', () => {
    expect(decodeSafe(auditLogQuerySchema)({ format: 'xlsx' }).success).toBe(false)
    expect(decodeSafe(auditLogQuerySchema)({ format: 'json' }).success).toBe(false)
  })
})
