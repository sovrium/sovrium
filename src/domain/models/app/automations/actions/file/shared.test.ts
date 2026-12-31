/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { FileActionResultSchema, TEMP_STORAGE_PREFIX } from './shared'

describe('FileActionResultSchema', () => {
  const decode = Schema.decodeUnknownSync(FileActionResultSchema)

  test('should accept valid file action result', () => {
    const result = decode({
      key: 'uploads/doc.pdf',
      filename: 'doc.pdf',
      contentType: 'application/pdf',
      size: 1024,
    })
    expect(result.key).toBe('uploads/doc.pdf')
    expect(result.filename).toBe('doc.pdf')
    expect(result.contentType).toBe('application/pdf')
    expect(result.size).toBe(1024)
  })

  test('should accept result with optional signedUrl', () => {
    const result = decode({
      key: 'k',
      filename: 'f',
      contentType: 'text/plain',
      size: 10,
      signedUrl: 'https://example.com/signed',
    })
    expect(result.signedUrl).toBe('https://example.com/signed')
  })

  test('should reject missing required fields', () => {
    expect(() => decode({ key: 'k' })).toThrow()
  })
})

describe('TEMP_STORAGE_PREFIX', () => {
  test('should be defined as expected', () => {
    expect(TEMP_STORAGE_PREFIX).toBe('tmp/automations/')
  })
})
