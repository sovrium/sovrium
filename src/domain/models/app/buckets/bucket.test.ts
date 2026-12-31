/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { BucketNameSchema, BucketSchema, BucketsSchema } from './bucket'

// ---------------------------------------------------------------------------
// BucketNameSchema
// ---------------------------------------------------------------------------

describe('BucketNameSchema', () => {
  test('accepts valid kebab-case names', () => {
    expect(Schema.decodeSync(BucketNameSchema)('avatars')).toBe('avatars')
    expect(Schema.decodeSync(BucketNameSchema)('public-assets')).toBe('public-assets')
    expect(Schema.decodeSync(BucketNameSchema)('user-uploads')).toBe('user-uploads')
  })

  test('rejects uppercase', () => {
    expect(() => Schema.decodeSync(BucketNameSchema)('Avatars')).toThrow()
  })

  test('rejects starting with number', () => {
    expect(() => Schema.decodeSync(BucketNameSchema)('123-bucket')).toThrow()
  })

  test('rejects empty string', () => {
    expect(() => Schema.decodeSync(BucketNameSchema)('')).toThrow()
  })

  test('rejects names longer than 63 characters', () => {
    const longName = 'a' + 'b'.repeat(63)
    expect(() => Schema.decodeSync(BucketNameSchema)(longName)).toThrow()
  })
})

// ---------------------------------------------------------------------------
// BucketSchema
// ---------------------------------------------------------------------------

describe('BucketSchema', () => {
  test('accepts minimal bucket (name only)', () => {
    const result = Schema.decodeSync(BucketSchema)({ name: 'avatars' })
    expect(result.name).toBe('avatars')
    expect(result.public).toBeUndefined()
    expect(result.maxFileSize).toBeUndefined()
    expect(result.allowedMimeTypes).toBeUndefined()
    expect(result.permissions).toBeUndefined()
  })

  test('accepts bucket with all fields', () => {
    const result = Schema.decodeSync(BucketSchema)({
      name: 'documents',
      public: false,
      maxFileSize: 52_428_800,
      allowedMimeTypes: ['application/pdf', 'text/csv'],
      permissions: {
        upload: ['admin', 'editor'],
        download: 'authenticated',
        delete: ['admin'],
      },
    })
    expect(result.name).toBe('documents')
    expect(result.public).toBe(false)
    expect(result.maxFileSize).toBe(52_428_800)
    expect(result.allowedMimeTypes).toEqual(['application/pdf', 'text/csv'])
    expect(result.permissions?.upload).toEqual(['admin', 'editor'])
    expect(result.permissions?.download).toBe('authenticated')
  })

  test('accepts public bucket', () => {
    const result = Schema.decodeSync(BucketSchema)({
      name: 'public-assets',
      public: true,
    })
    expect(result.public).toBe(true)
  })

  test('accepts permissions with "all" literal', () => {
    const result = Schema.decodeSync(BucketSchema)({
      name: 'open',
      permissions: { download: 'all', upload: 'all' },
    })
    expect(result.permissions?.download).toBe('all')
    expect(result.permissions?.upload).toBe('all')
  })

  test('rejects maxFileSize of 0', () => {
    expect(() => Schema.decodeSync(BucketSchema)({ name: 'test', maxFileSize: 0 })).toThrow()
  })

  test('rejects empty allowedMimeTypes array', () => {
    expect(() => Schema.decodeSync(BucketSchema)({ name: 'test', allowedMimeTypes: [] })).toThrow()
  })

  test('rejects missing name', () => {
    expect(() => Schema.decodeUnknownSync(BucketSchema)({ public: true })).toThrow()
  })
})

// ---------------------------------------------------------------------------
// BucketsSchema (array with uniqueness)
// ---------------------------------------------------------------------------

describe('BucketsSchema', () => {
  test('accepts empty array', () => {
    const result = Schema.decodeSync(BucketsSchema)([])
    expect(result).toEqual([])
  })

  test('accepts multiple buckets with unique names', () => {
    const result = Schema.decodeSync(BucketsSchema)([
      { name: 'avatars', public: true },
      { name: 'documents' },
      { name: 'attachments' },
    ])
    expect(result).toHaveLength(3)
  })

  test('preserves declaration order', () => {
    const result = Schema.decodeSync(BucketsSchema)([{ name: 'avatars' }, { name: 'invoices' }])
    expect(result.map((bucket) => bucket.name)).toEqual(['avatars', 'invoices'])
  })

  test('rejects duplicate bucket names', () => {
    expect(() =>
      Schema.decodeSync(BucketsSchema)([{ name: 'avatars' }, { name: 'avatars' }])
    ).toThrow(/Duplicate bucket names/)
  })

  test('names the colliding bucket in the refusal', () => {
    // The keyspace is flat, so a second bucket claiming one name would
    // silently shadow the first's permissions — the refusal has to say which.
    expect(() =>
      Schema.decodeSync(BucketsSchema)([{ name: 'avatars' }, { name: 'avatars' }])
    ).toThrow(/avatars/)
  })

  test('rejects a bucket named `system`, and says so', () => {
    // `system` is the built-in System Bucket every app carries without
    // declaring it; a declaration by that name would shadow it.
    expect(() =>
      Schema.decodeSync(BucketsSchema)([{ name: 'avatars' }, { name: 'system' }])
    ).toThrow(/'system' is reserved/)
  })

  test('accepts names that merely contain the reserved word', () => {
    const result = Schema.decodeSync(BucketsSchema)([
      { name: 'system-exports' },
      { name: 'file-system' },
    ])
    expect(result).toHaveLength(2)
  })

  test('accepts `default`, which is an ordinary bucket name again', () => {
    const result = Schema.decodeSync(BucketsSchema)([{ name: 'default' }])
    expect(result[0]?.name).toBe('default')
  })

  test('refuses a public bucket declaring a download condition, naming it', () => {
    const ownFiles = { field: 'uploadedBy', operator: 'eq', value: '$currentUser.id' } as const
    expect(() =>
      Schema.decodeSync(BucketsSchema)([
        {
          name: 'gallery',
          public: true,
          permissions: { fileRules: { download: { when: ownFiles } } },
        },
      ])
    ).toThrow(/Bucket 'gallery' is public/)
    // An upload condition on a public bucket is judged on every upload: accepted.
    expect(
      Schema.decodeSync(BucketsSchema)([
        {
          name: 'gallery',
          public: true,
          permissions: { fileRules: { upload: { when: ownFiles } } },
        },
      ])
    ).toHaveLength(1)
  })
})

describe('BucketSchema description', () => {
  test('accepts a one-line description, leaves it optional, and refuses a line break', () => {
    const decode = Schema.decodeUnknownSync(BucketSchema)
    expect(decode({ name: 'contracts', description: 'Signed contracts.' }).description).toBe(
      'Signed contracts.'
    )
    expect(decode({ name: 'photos' }).description).toBeUndefined()
    expect(() => decode({ name: 'contracts', description: 'one\ntwo' })).toThrow()
  })
})
