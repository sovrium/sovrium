/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { computerPrintContentType, computerPrintCopies } from './computer-print-service'

describe('computerPrintContentType', () => {
  test('takes a PDF, an image or plain text, its extension in any case', () => {
    expect(computerPrintContentType('parcel-6A12345678901.pdf')).toBe('application/pdf')
    expect(computerPrintContentType('labels/LABEL.PDF')).toBe('application/pdf')
    expect(computerPrintContentType('scan.jpeg')).toBe('image/jpeg')
    expect(computerPrintContentType('notes.txt')).toBe('text/plain')
  })

  test('refuses every other type, a script and a name without extension', () => {
    expect(computerPrintContentType('packing-slip-0412.docx')).toBeUndefined()
    expect(computerPrintContentType('reprint-all.command')).toBeUndefined()
    expect(computerPrintContentType('label.pdf.sh')).toBeUndefined()
    expect(computerPrintContentType('.pdf')).toBeUndefined()
    expect(computerPrintContentType('README')).toBeUndefined()
  })
})

describe('computerPrintCopies', () => {
  test('is one when absent, and the number written otherwise', () => {
    expect(computerPrintCopies(undefined)).toBe(1)
    expect(computerPrintCopies(2)).toBe(2)
    expect(computerPrintCopies('3')).toBe(3)
  })

  test('never leaves the bounds', () => {
    expect(computerPrintCopies(0)).toBe(1)
    expect(computerPrintCopies(99)).toBe(20)
    expect(computerPrintCopies(1.5)).toBe(1)
  })
})
