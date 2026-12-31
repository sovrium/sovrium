/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  extractAttachmentReferences,
  mixesContentAndReference,
  referencesInCell,
} from './attachment-reference-service'

const KEY = '0b7e2c1a-1d2f-4a3b-8c4d-5e6f7a8b9c0d-bail.pdf'
const ADDRESS = `/api/buckets/contracts/files/${KEY}`

describe('extractAttachmentReferences', () => {
  test('reads a key, an address and an object alike', () => {
    expect(extractAttachmentReferences(KEY)).toEqual([KEY])
    expect(extractAttachmentReferences(ADDRESS)).toEqual([KEY])
    expect(extractAttachmentReferences({ key: KEY })).toEqual([KEY])
    expect(extractAttachmentReferences({ url: ADDRESS })).toEqual([KEY])
  })

  test('reads every address an object carries, and each file of a list once', () => {
    expect(extractAttachmentReferences({ key: 'other.pdf', url: ADDRESS })).toEqual([
      'other.pdf',
      KEY,
    ])
    expect(extractAttachmentReferences([KEY, ADDRESS, 'b.pdf'])).toEqual([KEY, 'b.pdf'])
  })

  test('names nothing for an empty value, an inline file or an outside address', () => {
    expect(extractAttachmentReferences(null)).toEqual([])
    expect(extractAttachmentReferences('')).toEqual([])
    expect(extractAttachmentReferences({ name: 'a.pdf', content: 'JVBERg==' })).toEqual([])
    expect(extractAttachmentReferences({ url: 'https://example.com/a.pdf' })).toEqual([])
  })
})

describe('an object with a file of its own and the name of another', () => {
  const own = { name: 'a.pdf', content: 'JVBERg==' }

  test('names the stored file whatever else it carries', () => {
    expect(extractAttachmentReferences({ ...own, key: KEY })).toEqual([KEY])
    expect(extractAttachmentReferences({ ...own, url: ADDRESS })).toEqual([KEY])
    expect(extractAttachmentReferences({ ...own, signedUrl: ADDRESS })).toEqual([KEY])
    expect(referencesInCell(JSON.stringify([{ ...own, key: KEY }]))).toEqual([KEY])
  })

  test('is told apart from an object that does one of the two', () => {
    expect(mixesContentAndReference({ ...own, key: KEY })).toBe(true)
    expect(mixesContentAndReference(['b.pdf', { ...own, url: ADDRESS }])).toBe(true)
    expect(mixesContentAndReference(own)).toBe(false)
    expect(mixesContentAndReference({ name: 'a.pdf', key: KEY })).toBe(false)
    expect(mixesContentAndReference(KEY)).toBe(false)
    expect(mixesContentAndReference(null)).toBe(false)
  })
})

describe('referencesInCell', () => {
  test('decodes the JSON text SQLite hands back, a list or an object', () => {
    expect(referencesInCell(JSON.stringify([KEY, 'b.pdf']))).toEqual([KEY, 'b.pdf'])
    expect(referencesInCell(JSON.stringify({ key: KEY, name: 'bail.pdf' }))).toEqual([KEY])
  })

  test('reads a bare key as itself', () => {
    expect(referencesInCell(KEY)).toEqual([KEY])
  })
})
