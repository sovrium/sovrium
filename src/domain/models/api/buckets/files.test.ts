/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { unknownNameIn } from '@/domain/kernel/config-parsing/unknown-name'
import {
  bucketFileListQuerySchema,
  bucketFileListResponseSchema,
  bucketUploadResponseSchema,
  signBatchRequestSchema,
  signRequestSchema,
  signedUploadResponseSchema,
  signedUrlBatchResponseSchema,
  signedUrlResponseSchema,
} from './files'

const stored = {
  success: true,
  key: '0b6c3f2e-8d41-4f7a-9c55-1e2d3a4b5c6d-billing-portal.tar.gz',
  size: 48_213,
  mimeType: 'application/gzip',
  filename: 'billing-portal.tar.gz',
}

describe('bucketUploadResponseSchema', () => {
  test('decodes the 201 answer the upload route writes', () => {
    const answer = decodeOrThrow(bucketUploadResponseSchema)(stored)
    expect(answer.key).toBe('0b6c3f2e-8d41-4f7a-9c55-1e2d3a4b5c6d-billing-portal.tar.gz')
    expect(answer.size).toBe(48_213)
    expect(answer.mimeType).toBe('application/gzip')
    expect(answer.filename).toBe('billing-portal.tar.gz')
  })

  test('accepts an empty file', () => {
    expect(decodeOrThrow(bucketUploadResponseSchema)({ ...stored, size: 0 }).size).toBe(0)
  })

  test('refuses an answer without a key, or with an empty one', () => {
    const { key: _omitted, ...withoutKey } = stored
    expect(() => decodeOrThrow(bucketUploadResponseSchema)(withoutKey)).toThrow()
    expect(() => decodeOrThrow(bucketUploadResponseSchema)({ ...stored, key: '' })).toThrow()
  })

  test('refuses a failed or malformed answer', () => {
    expect(() => decodeOrThrow(bucketUploadResponseSchema)({ ...stored, success: false })).toThrow()
    expect(() => decodeOrThrow(bucketUploadResponseSchema)({ ...stored, size: -1 })).toThrow()
    expect(() => decodeOrThrow(bucketUploadResponseSchema)({ ...stored, size: 1.5 })).toThrow()
  })

  test('publishes a description on every field', () => {
    for (const [name, field] of Object.entries(bucketUploadResponseSchema.fields)) {
      const description = (field.ast.annotations as { description?: string } | undefined)
        ?.description
      expect(description, name).toBeTruthy()
    }
  })
})

/** The route's literal body must leave the decode byte for byte. */
const expectUnchanged = (schema: Parameters<typeof decodeOrThrow>[0], body: unknown) =>
  expect(JSON.stringify(decodeOrThrow(schema)(body))).toBe(JSON.stringify(body))

describe('the signed-URL answers', () => {
  const signed = { signedUrl: 'https://x.test/s', expiresAt: '2026-10-30T10:15:00.000Z' }

  test('one signed URL names what it allows', () => {
    expectUnchanged(signedUrlResponseSchema, { success: true, ...signed, operation: 'upload' })
  })

  test('a stored upload names its key', () => {
    expectUnchanged(signedUploadResponseSchema, { success: true, path: 'a/b.png' })
  })

  test('a batch answers each file, signed or refused, in request order', () => {
    expectUnchanged(signedUrlBatchResponseSchema, {
      results: [
        { path: 'a.png', ...signed },
        { path: 'b.png', error: 'not_found' },
        { path: 'c.png', error: 'conflict' },
      ],
    })
  })
})

describe('the bucket file listing', () => {
  test('decodes a page of listed files and the end of the list', () => {
    const page = decodeOrThrow(bucketFileListResponseSchema)({
      items: [
        {
          key: 'receipts/2026-11-taxi.pdf',
          filename: '2026-11-taxi.pdf',
          mimeType: 'application/pdf',
          size: 18_442,
          createdAt: '2026-11-16T09:12:00.000Z',
        },
      ],
      nextCursor: null,
    })
    expect(page.items[0]?.key).toBe('receipts/2026-11-taxi.pdf')
    expect(page.nextCursor).toBeNull()
  })

  test('refuses a negative size', () => {
    expect(() =>
      decodeOrThrow(bucketFileListResponseSchema)({
        items: [{ key: 'a', filename: 'a', mimeType: 'text/plain', size: -1, createdAt: 'x' }],
        nextCursor: null,
      })
    ).toThrow()
  })

  test('reads a prefix and defaults the page size to 50', () => {
    const query = decodeOrThrow(bucketFileListQuerySchema)({ prefix: 'receipts/' })
    expect(query.prefix).toBe('receipts/')
    expect(query.limit).toBe(50)
  })

  test('refuses a page larger than 200', () => {
    expect(() => decodeOrThrow(bucketFileListQuerySchema)({ limit: '201' })).toThrow()
  })
})

const whole = { path: 'a.pdf', operation: 'upload', expiresIn: 60, maxSize: 8, contentType: 'x/y' }

describe('signRequestSchema', () => {
  test('takes its five names and leaves their values to the signing rules', () => {
    expect(unknownNameIn(signRequestSchema)(whole)).toBeUndefined()
    expect(unknownNameIn(signRequestSchema)({ path: 4, expiresIn: 'soon' })).toBeUndefined()
  })

  test('names any other', () => {
    expect(unknownNameIn(signRequestSchema)({ ...whole, expires_in: 60 })?.path).toBe('expires_in')
  })
})

describe('signBatchRequestSchema', () => {
  test('takes the limits in each entry, never beside the list', () => {
    const unknownIn = unknownNameIn(signBatchRequestSchema)
    expect(unknownIn({ files: [whole, { path: 'b' }] })).toBeUndefined()
    expect(unknownIn({ files: [whole], expiresIn: 60 })?.path).toBe('expiresIn')
    expect(unknownIn({ files: [whole, { path: 'b', expires: 60 }] })?.path).toBe('files[1].expires')
  })

  test('an entry that is no object has no unknown name: the route answers it', () => {
    expect(unknownNameIn(signBatchRequestSchema)({ files: ['a.pdf'] })).toBeUndefined()
  })
})
