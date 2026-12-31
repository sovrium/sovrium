/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { SignaturePadTypeLiteral, signaturePadFields } from './signature-pad'

const decode = Schema.decodeUnknownSync(Schema.Struct(signaturePadFields))

describe('signature-pad', () => {
  test('SignaturePadTypeLiteral decodes "signature-pad"', () => {
    expect(Schema.decodeSync(SignaturePadTypeLiteral)('signature-pad')).toBe('signature-pad')
  })

  test('decodes a pad with its statement, well height, pen width and typed path', () => {
    const decoded = decode({
      field: 'client_signature',
      statement: 'I approve the quote of $record.total.',
      height: 200,
      penWidth: 3,
      allowTyped: false,
    })
    expect(decoded.statement).toBe('I approve the quote of $record.total.')
    expect(decoded.allowTyped).toBe(false)
  })

  test('requires the field and a non-empty statement', () => {
    expect(() => decode({ statement: 'I agree.' })).toThrow('field')
    expect(() => decode({ field: 'client_signature', statement: '' })).toThrow('at ["statement"]')
  })

  test('refuses a well shorter than 80 px and a pen wider than 8 px', () => {
    const base = { field: 'client_signature', statement: 'I agree.' }
    expect(() => decode({ ...base, height: 40 })).toThrow('at ["height"]')
    expect(() => decode({ ...base, penWidth: 12 })).toThrow('at ["penWidth"]')
  })
})
