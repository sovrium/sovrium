/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateFieldBucketReferences } from './field-bucket-reference-validation'

const library = (bucket: string, buckets?: readonly { readonly name: string }[]) => ({
  ...(buckets === undefined ? {} : { buckets }),
  tables: [
    {
      name: 'albums',
      fields: [
        { name: 'title', type: 'single-line-text' },
        { name: 'cover', type: 'single-attachment', bucket },
        { name: 'scans', type: 'multiple-attachments' },
      ],
    },
  ],
})

const quotes = (bucket?: string) => ({
  buckets: [{ name: 'contracts' }],
  tables: [
    {
      name: 'quotes',
      fields: [{ name: 'client_signature', type: 'signature', ...(bucket ? { bucket } : {}) }],
    },
  ],
})

describe('validateFieldBucketReferences', () => {
  test('refuses an undeclared bucket when the app declares no bucket at all', () => {
    expect(validateFieldBucketReferences(library('photos'))).toBe(
      "Table 'albums' field 'cover' references undefined bucket 'photos'. Valid buckets: "
    )
  })

  test('refuses an undeclared bucket beside declared ones, listing them', () => {
    expect(validateFieldBucketReferences(library('photos', [{ name: 'covers' }]))).toBe(
      "Table 'albums' field 'cover' references undefined bucket 'photos'. Valid buckets: covers"
    )
  })

  test('accepts a declared bucket, system and avatars, and a field naming none', () => {
    expect(validateFieldBucketReferences(library('covers', [{ name: 'covers' }]))).toBe(true)
    expect(validateFieldBucketReferences(library('system'))).toBe(true)
    expect(validateFieldBucketReferences(library('avatars', [{ name: 'covers' }]))).toBe(true)
  })

  test('refuses a signature field naming an undeclared bucket, as an attachment', () => {
    expect(validateFieldBucketReferences(quotes('signatures'))).toBe(
      "Table 'quotes' field 'client_signature' references undefined bucket 'signatures'. Valid buckets: contracts"
    )
    expect(validateFieldBucketReferences(quotes())).toBe(true)
  })

  test('ignores a bucket prop on a field that takes none', () => {
    const app = { tables: [{ name: 'a', fields: [{ name: 'b', type: 'url', bucket: 'x' }] }] }
    expect(validateFieldBucketReferences(app)).toBe(true)
  })
})
