/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { Schema } from 'effect'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import {
  bucketFilesSortSchema,
  bucketFilesOrderSchema,
  bucketFileItemSchema,
  bucketFilesQuerySchema,
  bucketFilesResponseSchema,
  normalizeBucketFilesSortKey,
} from './files'

const validFile = {
  key: 'uploads/2026/report-q1.pdf',
  filename: 'report-q1.pdf',
  size: 348_213,
  mimeType: 'application/pdf',
  createdAt: '2026-03-15T09:42:00.000Z',
  file: {
    key: 'uploads/2026/report-q1.pdf',
    mimeType: 'application/pdf',
    url: '/api/buckets/documents/files/uploads/2026/report-q1.pdf',
  },
}

describe('bucketFilesSortSchema', () => {
  test('defaults to "createdAt" when omitted', () => {
    expect(decodeOrThrow(Schema.Struct({ sort: bucketFilesSortSchema }))({}).sort).toBe('createdAt')
  })

  test('accepts one key per rendered browser column', () => {
    // The grid declares exactly these four sortable columns, so each has to be
    // a key the endpoint can be told — a column whose header emits a key the
    // enum lacks answers 400 where the operator asked for an ordering.
    expect(decodeOrThrow(bucketFilesSortSchema)('filename')).toBe('filename')
    expect(decodeOrThrow(bucketFilesSortSchema)('mimeType')).toBe('mimeType')
    expect(decodeOrThrow(bucketFilesSortSchema)('size')).toBe('size')
    expect(decodeOrThrow(bucketFilesSortSchema)('createdAt')).toBe('createdAt')
  })

  test('rejects the legacy `date` spelling — it is normalised BEFORE validation', () => {
    // `date` is still accepted by the endpoint, but as an alias the route
    // rewrites (see normalizeBucketFilesSortKey). The enum itself carries one
    // spelling per column deliberately: two independent spellings for one
    // column would drift.
    expect(() => decodeOrThrow(bucketFilesSortSchema)('date')).toThrow()
  })

  test('rejects an unknown sort key', () => {
    expect(() => decodeOrThrow(bucketFilesSortSchema)('nosuchfield')).toThrow()
  })
})

describe('normalizeBucketFilesSortKey', () => {
  test('rewrites the legacy `date` spelling to the canonical column name', () => {
    expect(normalizeBucketFilesSortKey('date')).toBe('createdAt')
  })

  test('leaves a canonical key untouched', () => {
    expect(normalizeBucketFilesSortKey('createdAt')).toBe('createdAt')
    expect(normalizeBucketFilesSortKey('filename')).toBe('filename')
  })

  test('passes an unknown key through so it still fails validation', () => {
    // It must not widen what can be SERVED. An unknown key reaching the schema
    // unchanged is what keeps `?sort=nosuchfield` a 400 rather than a 200 over
    // whatever order the store happened to yield.
    expect(normalizeBucketFilesSortKey('nosuchfield')).toBe('nosuchfield')
  })

  test('passes an absent key through so the schema default applies', () => {
    expect(normalizeBucketFilesSortKey(undefined)).toBeUndefined()
  })
})

describe('bucketFilesOrderSchema', () => {
  test('defaults to "desc" when omitted', () => {
    expect(decodeOrThrow(Schema.Struct({ order: bucketFilesOrderSchema }))({}).order).toBe('desc')
  })

  test('accepts asc and desc', () => {
    expect(decodeOrThrow(bucketFilesOrderSchema)('asc')).toBe('asc')
    expect(decodeOrThrow(bucketFilesOrderSchema)('desc')).toBe('desc')
  })

  test('rejects an unknown direction', () => {
    expect(() => decodeOrThrow(bucketFilesOrderSchema)('descending')).toThrow()
  })
})

describe('bucketFileItemSchema', () => {
  test('accepts a fully-populated file row', () => {
    const result = decodeOrThrow(bucketFileItemSchema)(validFile)
    expect(result.key).toBe('uploads/2026/report-q1.pdf')
    expect(result.filename).toBe('report-q1.pdf')
    expect(result.size).toBe(348_213)
    expect(result.mimeType).toBe('application/pdf')
  })

  test('accepts a zero-byte file (empty upload is still a valid row)', () => {
    expect(decodeOrThrow(bucketFileItemSchema)({ ...validFile, size: 0 }).size).toBe(0)
  })

  test('rejects a negative size', () => {
    expect(() => decodeOrThrow(bucketFileItemSchema)({ ...validFile, size: -1 })).toThrow()
  })

  test('rejects an empty key', () => {
    expect(() => decodeOrThrow(bucketFileItemSchema)({ ...validFile, key: '' })).toThrow()
  })

  test('rejects an empty mimeType', () => {
    expect(() => decodeOrThrow(bucketFileItemSchema)({ ...validFile, mimeType: '' })).toThrow()
  })

  test('rejects a non-ISO createdAt', () => {
    expect(() =>
      decodeOrThrow(bucketFileItemSchema)({ ...validFile, createdAt: 'last tuesday' })
    ).toThrow()
  })

  test('carries the file as an attachment value, which the upload echo leaves out', () => {
    expect(decodeOrThrow(bucketFileItemSchema)(validFile).file?.url).toBe(
      '/api/buckets/documents/files/uploads/2026/report-q1.pdf'
    )
    const { file: _file, ...withoutFile } = validFile
    expect(decodeOrThrow(bucketFileItemSchema)(withoutFile).file).toBeUndefined()
  })

  test('has no _admin envelope (file rows are flat admin-only projections)', () => {
    const result = decodeOrThrow(bucketFileItemSchema)({
      ...validFile,
      // An extraneous `_admin` is stripped by the schema (not in the shape).
      _admin: { lastModifiedBy: null, deletedAt: null },
    })
    expect('_admin' in result).toBe(false)
  })
})

describe('bucketFilesQuerySchema', () => {
  test('applies all defaults when no fields are supplied', () => {
    const result = decodeOrThrow(bucketFilesQuerySchema)({})
    expect(result.limit).toBe(50)
    expect(result.cursor).toBeUndefined()
    expect(result.sort).toBe('createdAt')
    expect(result.order).toBe('desc')
    expect(result.type).toBeUndefined()
  })

  test('coerces a numeric-string limit to a number', () => {
    expect(decodeOrThrow(bucketFilesQuerySchema)({ limit: '120' }).limit).toBe(120)
  })

  test('rejects a limit above the cursor-pagination ceiling (200)', () => {
    expect(() => decodeOrThrow(bucketFilesQuerySchema)({ limit: 500 })).toThrow()
  })

  test('accepts a prefix mimeType filter', () => {
    expect(decodeOrThrow(bucketFilesQuerySchema)({ type: 'image/' }).type).toBe('image/')
  })

  test('accepts an exact mimeType filter', () => {
    expect(decodeOrThrow(bucketFilesQuerySchema)({ type: 'image/png' }).type).toBe('image/png')
  })

  test('accepts a fully-populated query', () => {
    const result = decodeOrThrow(bucketFilesQuerySchema)({
      cursor: 'eyJhZnRlcklkIjoiYWJjIn0=',
      limit: 100,
      sort: 'size',
      order: 'asc',
      type: 'application/pdf',
    })
    expect(result.cursor).toBe('eyJhZnRlcklkIjoiYWJjIn0=')
    expect(result.sort).toBe('size')
    expect(result.order).toBe('asc')
    expect(result.type).toBe('application/pdf')
  })
})

describe('bucketFilesResponseSchema', () => {
  test('accepts a populated page with totalBytes and a non-null cursor', () => {
    const result = decodeOrThrow(bucketFilesResponseSchema)({
      items: [validFile],
      nextCursor: 'eyJhZnRlcklkIjoiZGVmIn0=',
      totalBytes: 1_048_576,
      sortKeys: ['filename', 'mimeType', 'size', 'createdAt'],
    })
    expect(result.items).toHaveLength(1)
    expect(result.nextCursor).toBe('eyJhZnRlcklkIjoiZGVmIn0=')
    expect(result.totalBytes).toBe(1_048_576)
  })

  test('accepts an empty page (empty bucket) with totalBytes 0 and null cursor', () => {
    const result = decodeOrThrow(bucketFilesResponseSchema)({
      items: [],
      nextCursor: null,
      totalBytes: 0,
      sortKeys: ['filename', 'mimeType', 'size', 'createdAt'],
    })
    expect(result.items).toEqual([])
    expect(result.nextCursor).toBeNull()
    expect(result.totalBytes).toBe(0)
  })

  test('rejects a response missing totalBytes', () => {
    expect(() =>
      decodeOrThrow(bucketFilesResponseSchema)({ items: [validFile], nextCursor: null })
    ).toThrow()
  })

  test('rejects a negative totalBytes', () => {
    expect(() =>
      decodeOrThrow(bucketFilesResponseSchema)({ items: [], nextCursor: null, totalBytes: -1 })
    ).toThrow()
  })

  test('rejects a response where an item fails the inner file schema', () => {
    const broken = { ...validFile, size: -5 }
    expect(() =>
      decodeOrThrow(bucketFilesResponseSchema)({ items: [broken], nextCursor: null, totalBytes: 0 })
    ).toThrow()
  })
})

describe('bucketFileItemSchema — record linkage', () => {
  test('accepts the record linkage the system bucket listing carries', () => {
    const item = decodeOrThrow(bucketFileItemSchema)({
      ...validFile,
      bucket: 'documents',
      table: 'contracts',
      recordId: '42',
      field: 'signed_copy',
    })
    expect(item.bucket).toBe('documents')
    expect(item.table).toBe('contracts')
    expect(item.recordId).toBe('42')
    expect(item.field).toBe('signed_copy')
  })

  test('keeps the four linkage keys optional, so a declared bucket listing is unchanged', () => {
    const item = decodeOrThrow(bucketFileItemSchema)(validFile)
    expect(item.table).toBeUndefined()
    expect(item.bucket).toBeUndefined()
  })
})
