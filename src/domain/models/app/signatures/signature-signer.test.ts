/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { SignaturePlacementSchema, SignatureSignerSchema } from './signature-signer'

const decodeSigner = (value: unknown) => Schema.decodeUnknownSync(SignatureSignerSchema)(value)
const decodePlacement = (value: unknown) =>
  Schema.decodeUnknownSync(SignaturePlacementSchema)(value)

describe('SignatureSignerSchema', () => {
  test('accepts a signer read from the record', () => {
    const signer = decodeSigner({
      name: 'employee',
      email: '$record.employee_email',
      phone: '$record.employee_phone',
      displayName: '$record.employee_name',
      field: 'employee_signature',
    })
    expect(signer.name).toBe('employee')
  })

  test('refuses a name that is not lowercase words', () => {
    expect(() => decodeSigner({ name: 'Employee', email: 'a@b.c', field: 'sig' })).toThrow(
      /lowercase/
    )
  })

  test('requires an email and a field', () => {
    expect(() => decodeSigner({ name: 'employee', field: 'sig' })).toThrow()
    expect(() => decodeSigner({ name: 'employee', email: 'a@b.c' })).toThrow()
  })
})

describe('SignaturePlacementSchema', () => {
  test('accepts a named PDF field', () => {
    expect(decodePlacement({ pdfField: 'employee_sig' })).toEqual({ pdfField: 'employee_sig' })
  })

  test('accepts a page number or last, with a point and an optional width', () => {
    expect(decodePlacement({ page: 2, at: { x: 10, y: 20 } })).toEqual({
      page: 2,
      at: { x: 10, y: 20 },
    })
    expect(decodePlacement({ page: 'last', at: { x: 320, y: 640 }, width: 180 })).toEqual({
      page: 'last',
      at: { x: 320, y: 640 },
      width: 180,
    })
  })

  test('refuses page zero, a negative point and a zero width', () => {
    expect(() => decodePlacement({ page: 0, at: { x: 1, y: 1 } })).toThrow()
    expect(() => decodePlacement({ page: 1, at: { x: -1, y: 1 } })).toThrow()
    expect(() => decodePlacement({ page: 1, at: { x: 1, y: 1 }, width: 0 })).toThrow()
  })
})
