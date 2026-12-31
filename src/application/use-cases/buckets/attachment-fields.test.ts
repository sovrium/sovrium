/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { newAttachmentReferences } from './attachment-fields'

const PAYSLIP = '0b9f6f1e-2c1d-4c55-9f7b-1a2b3c4d5e6f-bulletin-octobre.pdf'
const RECEIPT = '7c2d8e10-6a4b-4f1e-8d2c-9e8f7a6b5c4d-ticket-parking.pdf'
const OTHER = 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d-bulletin-martin.pdf'

describe('newAttachmentReferences', () => {
  test('a key the stored row holds in the same field is no new reference', () => {
    expect(
      newAttachmentReferences('bulletin', { bulletin: PAYSLIP }, [{ bulletin: PAYSLIP }])
    ).toEqual([])
  })

  test('a key the stored row holds in another field stays new', () => {
    expect(
      newAttachmentReferences('justificatif', { justificatif: PAYSLIP }, [
        { bulletin: PAYSLIP, justificatif: RECEIPT },
      ])
    ).toEqual([PAYSLIP])
  })

  test('a key the field does not hold stays new, beside a held one', () => {
    expect(
      newAttachmentReferences('pieces', { pieces: [PAYSLIP, OTHER] }, [{ pieces: [PAYSLIP] }])
    ).toEqual([OTHER])
  })

  test('no stored row, an empty stored value or a missing one exempts nothing', () => {
    expect(newAttachmentReferences('bulletin', { bulletin: PAYSLIP }, [])).toEqual([PAYSLIP])
    expect(newAttachmentReferences('bulletin', { bulletin: PAYSLIP }, [{ bulletin: '' }])).toEqual([
      PAYSLIP,
    ])
    expect(
      newAttachmentReferences('bulletin', { bulletin: PAYSLIP }, [{ bulletin: null }])
    ).toEqual([PAYSLIP])
    expect(newAttachmentReferences('bulletin', { bulletin: PAYSLIP }, [{}])).toEqual([PAYSLIP])
  })

  test('a key held in a field the writer may not read, or reads masked, is checked as new', () => {
    // Her read serves no such field, or serves it masked: the held rows are what she is served.
    expect(
      newAttachmentReferences('bulletin', { bulletin: PAYSLIP }, [{ objet: 'Avance' }])
    ).toEqual([PAYSLIP])
    expect(
      newAttachmentReferences('bulletin', { bulletin: PAYSLIP }, [
        { bulletin: `****${PAYSLIP.slice(-4)}` },
      ])
    ).toEqual([PAYSLIP])
  })

  test('a key only some of the rows a write lands on hold stays new', () => {
    expect(
      newAttachmentReferences('bulletin', { bulletin: PAYSLIP }, [
        { bulletin: PAYSLIP },
        { bulletin: OTHER },
      ])
    ).toEqual([PAYSLIP])
  })

  test('a list stored as JSON text, and a metadata object, are read as their keys', () => {
    expect(
      newAttachmentReferences('pieces', { pieces: [PAYSLIP, RECEIPT] }, [
        { pieces: JSON.stringify([PAYSLIP, RECEIPT]) },
      ])
    ).toEqual([])
    expect(
      newAttachmentReferences('bulletin', { bulletin: { key: PAYSLIP } }, [
        { bulletin: JSON.stringify({ key: PAYSLIP, filename: 'bulletin-octobre.pdf' }) },
      ])
    ).toEqual([])
  })
})
