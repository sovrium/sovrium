/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  ASSET_MAX_BYTES,
  assetContentIssue,
  assetContentType,
  assetSizeIssue,
  matchesAssetKind,
} from './asset-content-validation'

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text)

describe('matchesAssetKind', () => {
  test('binary kinds are read from their magic bytes', () => {
    expect(matchesAssetKind('docx', new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0]))).toBe(true)
    expect(matchesAssetKind('docx', bytes('Contract between {{client.name}}'))).toBe(false)
    expect(matchesAssetKind('pdf', bytes('%PDF-1.4\n'))).toBe(true)
    expect(
      matchesAssetKind('image', new Uint8Array([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]))
    ).toBe(true)
    expect(matchesAssetKind('image', bytes('RIFF\u0000\u0000\u0000\u0000WEBP'))).toBe(true)
    expect(matchesAssetKind('font', bytes('wOF2....'))).toBe(true)
    expect(matchesAssetKind('font', bytes('<html>'))).toBe(false)
  })

  test('text kinds must be UTF-8 text, and an SVG must hold an <svg element', () => {
    expect(matchesAssetKind('html', bytes('<p>Hi</p>'))).toBe(true)
    expect(matchesAssetKind('html', new Uint8Array([0xff, 0xfe, 0x00]))).toBe(false)
    expect(matchesAssetKind('svg', bytes('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toBe(true)
    expect(matchesAssetKind('svg', bytes('<p>not svg</p>'))).toBe(false)
  })
})

describe('asset issues', () => {
  test('a mismatched kind names the path and the kind', () => {
    expect(assetContentIssue('templates/contract.docx', 'docx', bytes('text'))).toContain(
      'templates/contract.docx'
    )
    expect(assetContentIssue('templates/contract.docx', 'docx', bytes('text'))).toContain('docx')
  })

  test('the 10 MB limit is inclusive and named', () => {
    expect(assetSizeIssue('a.pdf', ASSET_MAX_BYTES)).toBeUndefined()
    expect(assetSizeIssue('a.pdf', ASSET_MAX_BYTES + 1)).toContain('10 MB')
    expect(assetSizeIssue('a.pdf', ASSET_MAX_BYTES + 1)).toContain('a.pdf')
  })

  test('content types follow the extension, then the kind', () => {
    expect(assetContentType('image', 'images/logo.png')).toBe('image/png')
    expect(assetContentType('html', 'templates/labels.tpl')).toBe('text/html')
  })
})
