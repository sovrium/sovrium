/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { documentKindOf, imageMediaTypeOf, matchesDocumentSignature } from './document-file-service'

const bytes = (...values: readonly number[]) => new Uint8Array(values)
const text = (value: string) => new TextEncoder().encode(value)

describe('documentKindOf', () => {
  test('names the kind of each document extension, whatever its case', () => {
    expect(documentKindOf('.pdf')).toBe('pdf')
    expect(documentKindOf('.DOCX')).toBe('word')
    expect(documentKindOf('.odt')).toBe('word')
    expect(documentKindOf('.md')).toBe('markdown')
    expect(documentKindOf('.jpeg')).toBe('image')
    expect(documentKindOf('.csv')).toBeUndefined()
  })

  test('names the media type a picture is sent as', () => {
    expect(imageMediaTypeOf('.png')).toBe('image/png')
    expect(imageMediaTypeOf('.jpg')).toBe('image/jpeg')
    expect(imageMediaTypeOf('.pdf')).toBeUndefined()
  })
})

describe('matchesDocumentSignature', () => {
  test('confirms a PDF, even after a little junk before its header', () => {
    expect(matchesDocumentSignature('.pdf', text('%PDF-1.7\n'))).toBe(true)
    expect(matchesDocumentSignature('.pdf', text('\n\n%PDF-1.4'))).toBe(true)
    expect(matchesDocumentSignature('.pdf', text('Volunteer sign-up'))).toBe(false)
  })

  test('confirms a Word package, an old Word file and a picture by their first bytes', () => {
    expect(matchesDocumentSignature('.docx', bytes(0x50, 0x4b, 0x03, 0x04, 0))).toBe(true)
    expect(
      matchesDocumentSignature('.doc', bytes(0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1))
    ).toBe(true)
    expect(
      matchesDocumentSignature('.png', bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a))
    ).toBe(true)
    expect(matchesDocumentSignature('.jpg', bytes(0xff, 0xd8, 0xff, 0xe0))).toBe(true)
    expect(matchesDocumentSignature('.webp', text('RIFF\0\0\0\0WEBPVP8 '))).toBe(true)
    expect(matchesDocumentSignature('.png', text('%PDF-1.4'))).toBe(false)
  })

  test('takes Markdown as UTF-8 text with no NUL byte', () => {
    expect(matchesDocumentSignature('.md', text('# Feedback\n\nYour email* [email]\n'))).toBe(true)
    expect(matchesDocumentSignature('.md', bytes(0x23, 0x00, 0x41))).toBe(false)
    expect(matchesDocumentSignature('.md', bytes(0xff, 0xfe, 0x41))).toBe(false)
  })
})
