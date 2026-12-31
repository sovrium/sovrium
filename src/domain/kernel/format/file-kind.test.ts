/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { fileKindOf } from './file-kind'

describe('fileKindOf', () => {
  test('names a known format by its short name', () => {
    expect(fileKindOf('application/pdf')).toEqual({ word: 'PDF' })
    expect(fileKindOf('image/jpeg')).toEqual({ word: 'JPEG' })
    expect(fileKindOf('image/svg+xml')).toEqual({ word: 'SVG' })
    expect(fileKindOf('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')).toEqual(
      { word: 'XLSX' }
    )
  })

  test('names a wildcard by its family', () => {
    expect(fileKindOf('image/*')).toEqual({ family: 'image' })
    expect(fileKindOf('video/*')).toEqual({ family: 'video' })
  })

  test('names any other type by its subtype when that is a short word', () => {
    expect(fileKindOf('image/png')).toEqual({ word: 'PNG' })
    expect(fileKindOf('application/x-zip')).toEqual({ word: 'ZIP' })
    expect(fileKindOf('text/csv')).toEqual({ word: 'CSV' })
  })

  test('keeps a type with no short name as written', () => {
    expect(fileKindOf('application/vnd.oasis.opendocument.text')).toEqual({
      word: 'application/vnd.oasis.opendocument.text',
    })
  })
})
