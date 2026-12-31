/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { FilePreviewTypeLiteral, filePreviewFields } from './file-preview'

const decode = Schema.decodeUnknownSync(Schema.Struct(filePreviewFields))

describe('file-preview', () => {
  test('FilePreviewTypeLiteral decodes "file-preview"', () => {
    expect(Schema.decodeSync(FilePreviewTypeLiteral)('file-preview')).toBe('file-preview')
  })

  test('decodes an attachment field preview with a toolbar and a file list', () => {
    const decoded = decode({
      field: 'invoice',
      height: 640,
      fit: 'width',
      toolbar: ['download', 'open', 'zoom'],
      list: 'auto',
      altField: 'invoice_caption',
    })
    expect(decoded.toolbar).toEqual(['download', 'open', 'zoom'])
  })

  test('decodes a fixed bucket file', () => {
    expect(decode({ file: { bucket: 'policies', key: 'handbook/2026.pdf' } }).file).toEqual({
      bucket: 'policies',
      key: 'handbook/2026.pdf',
    })
  })

  test('refuses an unknown tool, an empty bucket key and an unknown fit', () => {
    expect(() => decode({ field: 'invoice', toolbar: ['print'] })).toThrow('at ["toolbar"][0]')
    expect(() => decode({ file: { bucket: 'policies', key: '' } })).toThrow('at ["file"]["key"]')
    expect(() => decode({ field: 'invoice', fit: 'cover' })).toThrow('at ["fit"]')
  })
})
