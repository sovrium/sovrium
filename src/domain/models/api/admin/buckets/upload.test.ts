/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { bucketFileUploadResponseSchema } from './upload'

const validFile = {
  key: 'a1b2c3d4-e5f6-4789-a0b1-c2d3e4f5a6b7-report-q1.pdf',
  filename: 'report-q1.pdf',
  size: 348_213,
  mimeType: 'application/pdf',
  createdAt: '2026-03-15T09:42:00.000Z',
}

describe('bucketFileUploadResponseSchema', () => {
  test('accepts a well-formed created-file response', () => {
    const result = decodeOrThrow(bucketFileUploadResponseSchema)({ success: true, file: validFile })
    expect(result.success).toBe(true)
    expect(result.file.key).toBe('a1b2c3d4-e5f6-4789-a0b1-c2d3e4f5a6b7-report-q1.pdf')
    expect(result.file.filename).toBe('report-q1.pdf')
    expect(result.file.size).toBe(348_213)
    expect(result.file.mimeType).toBe('application/pdf')
    expect(result.file.createdAt).toBe('2026-03-15T09:42:00.000Z')
  })

  test('the created-file shape is the SAME flat row the file list returns (no _admin envelope)', () => {
    // An extraneous `_admin` is stripped — the upload echo must be identical to
    // a `GET …/files` row so the browser sees no drift between the two.
    const result = decodeOrThrow(bucketFileUploadResponseSchema)({
      success: true,
      file: { ...validFile, _admin: { lastModifiedBy: null, deletedAt: null } },
    })
    expect('_admin' in result.file).toBe(false)
  })

  test('accepts a zero-byte file (empty upload is still a valid created row)', () => {
    expect(
      decodeOrThrow(bucketFileUploadResponseSchema)({
        success: true,
        file: { ...validFile, size: 0 },
      }).file.size
    ).toBe(0)
  })

  test('rejects success: false (this schema is the 201 success body only)', () => {
    expect(() =>
      decodeOrThrow(bucketFileUploadResponseSchema)({ success: false, file: validFile })
    ).toThrow()
  })

  test('rejects a response missing the file block', () => {
    expect(() => decodeOrThrow(bucketFileUploadResponseSchema)({ success: true })).toThrow()
  })

  test('rejects a file with a negative size (inner row schema is enforced)', () => {
    expect(() =>
      decodeOrThrow(bucketFileUploadResponseSchema)({
        success: true,
        file: { ...validFile, size: -1 },
      })
    ).toThrow()
  })

  test('rejects a file with an empty key', () => {
    expect(() =>
      decodeOrThrow(bucketFileUploadResponseSchema)({
        success: true,
        file: { ...validFile, key: '' },
      })
    ).toThrow()
  })

  test('rejects a file with a non-ISO createdAt', () => {
    expect(() =>
      decodeOrThrow(bucketFileUploadResponseSchema)({
        success: true,
        file: { ...validFile, createdAt: 'last tuesday' },
      })
    ).toThrow()
  })
})
