/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import {
  bucketProviderSchema,
  bucketSchema,
  bucketAdminItemSchema,
  bucketsListQuerySchema,
  bucketsListResponseSchema,
} from './list'

const validBucket = {
  id: '11111111-2222-4333-8444-555555555555',
  name: 'default',
  provider: 's3' as const,
  region: 'eu-west-1',
  public: false,
  maxFileSize: null,
  allowedMimeTypes: null,
  createdAt: '2026-01-15T08:00:00.000Z',
  updatedAt: '2026-05-09T10:00:00.000Z',
}

const validAdminItem = {
  ...validBucket,
  _admin: {
    lastModifiedBy: {
      id: 'usr_01HK',
      type: 'user' as const,
      role: 'admin' as const,
      email: 'alice@example.com',
    },
    deletedAt: null,
    metadata: { fileCount: 12, totalBytes: 4096 },
  },
}

describe('bucketProviderSchema', () => {
  test('accepts every documented provider', () => {
    expect(decodeOrThrow(bucketProviderSchema)('s3')).toBe('s3')
    expect(decodeOrThrow(bucketProviderSchema)('local')).toBe('local')
    expect(decodeOrThrow(bucketProviderSchema)('bytea')).toBe('bytea')
  })

  test('rejects "disabled" (admin list never surfaces disabled providers)', () => {
    expect(() => decodeOrThrow(bucketProviderSchema)('disabled')).toThrow()
  })
})

describe('bucketSchema', () => {
  test('accepts a fully-populated S3 bucket with region', () => {
    const result = decodeOrThrow(bucketSchema)(validBucket)
    expect(result.name).toBe('default')
    expect(result.provider).toBe('s3')
    expect(result.region).toBe('eu-west-1')
  })

  test('accepts a local bucket with null region', () => {
    const result = decodeOrThrow(bucketSchema)({ ...validBucket, provider: 'local', region: null })
    expect(result.region).toBeNull()
  })

  test('rejects a name that fails the slug regex (uppercase)', () => {
    expect(() => decodeOrThrow(bucketSchema)({ ...validBucket, name: 'MyBucket' })).toThrow()
  })

  test('rejects a name longer than 63 characters', () => {
    const tooLong = 'a'.repeat(64)
    expect(() => decodeOrThrow(bucketSchema)({ ...validBucket, name: tooLong })).toThrow()
  })

  test('rejects a name starting or ending with a hyphen', () => {
    expect(() => decodeOrThrow(bucketSchema)({ ...validBucket, name: '-bucket' })).toThrow()
    expect(() => decodeOrThrow(bucketSchema)({ ...validBucket, name: 'bucket-' })).toThrow()
  })

  test('rejects a non-UUID id', () => {
    expect(() => decodeOrThrow(bucketSchema)({ ...validBucket, id: 'not-a-uuid' })).toThrow()
  })

  test('rejects a non-ISO createdAt', () => {
    expect(() => decodeOrThrow(bucketSchema)({ ...validBucket, createdAt: 'yesterday' })).toThrow()
  })
})

describe('bucketAdminItemSchema', () => {
  test('accepts a bucket extended with _admin envelope and metadata', () => {
    const result = decodeOrThrow(bucketAdminItemSchema)(validAdminItem)
    expect(result.name).toBe('default')
    expect(result._admin.metadata.fileCount).toBe(12)
    expect(result._admin.metadata.totalBytes).toBe(4096)
  })

  test('rejects an item missing the bucket-specific metadata block', () => {
    const without = { ...validAdminItem, _admin: { ...validAdminItem._admin, metadata: undefined } }
    expect(() => decodeOrThrow(bucketAdminItemSchema)(without)).toThrow()
  })

  test('rejects metadata with a negative fileCount', () => {
    const bad = {
      ...validAdminItem,
      _admin: { ...validAdminItem._admin, metadata: { fileCount: -1, totalBytes: 0 } },
    }
    expect(() => decodeOrThrow(bucketAdminItemSchema)(bad)).toThrow()
  })
})

describe('bucketAdminItemSchema label', () => {
  test('carries the bucket’s name made readable, and leaves it optional', () => {
    expect(
      decodeOrThrow(bucketAdminItemSchema)({ ...validAdminItem, label: 'Quote documents' }).label
    ).toBe('Quote documents')
    expect(decodeOrThrow(bucketAdminItemSchema)(validAdminItem).label).toBeUndefined()
  })
})

describe('bucketsListQuerySchema', () => {
  test('applies defaults when no fields are supplied', () => {
    const result = decodeOrThrow(bucketsListQuerySchema)({})
    expect(result.limit).toBe(50)
    expect(result.cursor).toBeUndefined()
    expect(result.provider).toBeUndefined()
    expect(result.include_deleted).toBe(false)
  })

  test('coerces include_deleted="true" to boolean true', () => {
    const result = decodeOrThrow(bucketsListQuerySchema)({ include_deleted: 'true' })
    expect(result.include_deleted).toBe(true)
  })

  test('coerces a numeric-string limit to a number', () => {
    const result = decodeOrThrow(bucketsListQuerySchema)({ limit: '120' })
    expect(result.limit).toBe(120)
  })

  test('rejects a limit above the cursor-pagination ceiling (200)', () => {
    expect(() => decodeOrThrow(bucketsListQuerySchema)({ limit: 500 })).toThrow()
  })

  test('rejects an unknown provider value', () => {
    expect(() => decodeOrThrow(bucketsListQuerySchema)({ provider: 'azure' })).toThrow()
  })

  test('accepts a fully-populated query', () => {
    const result = decodeOrThrow(bucketsListQuerySchema)({
      cursor: 'eyJ0Ijo3MTYzMDAwfQ==',
      limit: 100,
      provider: 'local',
      include_deleted: true,
    })
    expect(result.cursor).toBe('eyJ0Ijo3MTYzMDAwfQ==')
    expect(result.provider).toBe('local')
    expect(result.include_deleted).toBe(true)
  })
})

describe('bucketsListResponseSchema', () => {
  test('accepts a populated page with a non-null next cursor', () => {
    const result = decodeOrThrow(bucketsListResponseSchema)({
      items: [validAdminItem],
      nextCursor: 'eyJ0Ijo3MTYzMDAwfQ==',
    })
    expect(result.items).toHaveLength(1)
    expect(result.nextCursor).toBe('eyJ0Ijo3MTYzMDAwfQ==')
  })

  test('accepts an empty page with null cursor (end of stream)', () => {
    const result = decodeOrThrow(bucketsListResponseSchema)({ items: [], nextCursor: null })
    expect(result.items).toEqual([])
    expect(result.nextCursor).toBeNull()
  })

  test('rejects a response where an item fails the inner schema', () => {
    const broken = { ...validAdminItem, name: 'NOT_LOWERCASE' }
    expect(() =>
      decodeOrThrow(bucketsListResponseSchema)({ items: [broken], nextCursor: null })
    ).toThrow()
  })

  test('rejects a response missing nextCursor', () => {
    expect(() => decodeOrThrow(bucketsListResponseSchema)({ items: [validAdminItem] })).toThrow()
  })
})

describe('bucketSchema — declared upload rules', () => {
  test('states the rules a bucket declares, wildcards verbatim', () => {
    const bucket = decodeOrThrow(bucketSchema)({
      ...validBucket,
      name: 'avatars',
      public: true,
      maxFileSize: 2_097_152,
      allowedMimeTypes: ['image/*'],
    })
    expect(bucket).toMatchObject({
      public: true,
      maxFileSize: 2_097_152,
      allowedMimeTypes: ['image/*'],
    })
  })

  test('refuses a zero size cap — no cap is null, not 0', () => {
    expect(() => decodeOrThrow(bucketSchema)({ ...validBucket, maxFileSize: 0 })).toThrow()
  })

  test('requires the three rule keys to be present', () => {
    const { public: _p, ...withoutPublic } = validBucket
    expect(() => decodeOrThrow(bucketSchema)(withoutPublic)).toThrow()
  })
})

describe('bucketAdminItemSchema description', () => {
  test('carries what the bucket says it holds, and leaves it optional', () => {
    expect(
      decodeOrThrow(bucketAdminItemSchema)({ ...validAdminItem, description: 'Signed contracts.' })
        .description
    ).toBe('Signed contracts.')
    expect(decodeOrThrow(bucketAdminItemSchema)(validAdminItem).description).toBeUndefined()
  })
})
