/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  placeMark,
  placementRefusalOf,
  placesAnyMark,
  TYPED_MARK_ASPECT,
  type SignatureDocumentLayout,
} from './signature-placement-service'

const A4 = { x: 0, y: 0, width: 595, height: 842 }

const layout: SignatureDocumentLayout = {
  pages: [A4, A4],
  fields: [{ name: 'employee_sig', page: 1, rect: [500, 180, 320, 120] }],
}

describe('placeMark', () => {
  test('fills the box of a named field, its corners put in order', () => {
    expect(placeMark({ pdfField: 'employee_sig' }, layout, TYPED_MARK_ASPECT)).toEqual({
      placed: true,
      box: { page: 1, x: 320, y: 120, width: 180, height: 60 },
    })
  })

  test('refuses a field the document does not contain', () => {
    const verdict = placeMark({ pdfField: 'director_sig' }, layout, TYPED_MARK_ASPECT)
    expect(verdict.placed).toBe(false)
    expect(verdict.placed === false && verdict.code).toBe('placement-field-missing')
  })

  test('anchors a point at the top-left corner, at the default width', () => {
    expect(placeMark({ page: 1, at: { x: 72, y: 700 } }, layout, TYPED_MARK_ASPECT)).toEqual({
      placed: true,
      box: { page: 0, x: 72, y: 842 - 700 - 60, width: 180, height: 60 },
    })
  })

  test('resolves last to the last page and follows the drawn aspect', () => {
    expect(placeMark({ page: 'last', at: { x: 320, y: 640 }, width: 150 }, layout, 0.5)).toEqual({
      placed: true,
      box: { page: 1, x: 320, y: 842 - 640 - 75, width: 150, height: 75 },
    })
  })

  test('measures from a media box that does not start at the origin', () => {
    const shifted: SignatureDocumentLayout = {
      pages: [{ x: 10, y: 20, width: 600, height: 800 }],
      fields: [],
    }
    const verdict = placeMark({ page: 1, at: { x: 0, y: 0 }, width: 90 }, shifted, 1 / 3)
    expect(verdict).toEqual({
      placed: true,
      box: { page: 0, x: 10, y: 790, width: 90, height: 30 },
    })
  })

  test('refuses a page past the end of the document', () => {
    const verdict = placeMark({ page: 5, at: { x: 0, y: 0 } }, layout, TYPED_MARK_ASPECT)
    expect(verdict.placed === false && verdict.code).toBe('placement-page-missing')
  })
})

describe('placementRefusalOf', () => {
  test('names the first placement the document cannot hold', () => {
    expect(
      placementRefusalOf(
        [
          { name: 'employee', placement: { pdfField: 'employee_sig' } },
          { name: 'manager', placement: { page: 3, at: { x: 0, y: 0 } } },
          { name: 'witness', placement: { pdfField: 'witness_sig' } },
        ],
        layout
      )?.code
    ).toBe('placement-page-missing')
  })

  test('accepts signers who all fit, and signers without a placement', () => {
    expect(
      placementRefusalOf(
        [{ name: 'employee', placement: { pdfField: 'employee_sig' } }, { name: 'manager' }],
        layout
      )
    ).toBeUndefined()
  })
})

describe('placesAnyMark', () => {
  test('is true only when a signer declares a placement', () => {
    expect(placesAnyMark([{}, { placement: { pdfField: 'a' } }])).toBe(true)
    expect(placesAnyMark([{}, {}])).toBe(false)
  })
})
