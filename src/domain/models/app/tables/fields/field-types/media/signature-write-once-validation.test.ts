/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { isSigned, keepsStoredValue, signatureOverwriteOf } from './signature-write-once-validation'

const fields = [
  { name: 'client', type: 'single-line-text' },
  { name: 'client_signature', type: 'signature' },
]
const signature = { image: 'signatures/a.png', signerName: 'Hélène', method: 'typed' }

describe('signatureOverwriteOf', () => {
  test('a first signature is accepted', () => {
    expect(
      signatureOverwriteOf({
        fields,
        held: { client_signature: null },
        update: { client_signature: signature },
      })
    ).toBeUndefined()
  })

  test('replacing or clearing a stored signature is refused, naming the field', () => {
    const held = { client_signature: JSON.stringify(signature) }
    expect(
      signatureOverwriteOf({
        fields,
        held,
        update: { client_signature: { ...signature, signerName: 'X' } },
      })
    ).toBe('client_signature')
    expect(signatureOverwriteOf({ fields, held, update: { client_signature: null } })).toBe(
      'client_signature'
    )
  })

  test('resending the stored value, or not naming the field, changes nothing', () => {
    const held = { client_signature: signature }
    const reordered = { method: 'typed', signerName: 'Hélène', image: 'signatures/a.png' }
    expect(signatureOverwriteOf({ fields, held, update: { client_signature: reordered } })).toBe(
      undefined
    )
    expect(signatureOverwriteOf({ fields, held, update: { client: 'Lefort' } })).toBeUndefined()
  })

  test('a missing row is left to the update path', () => {
    expect(
      signatureOverwriteOf({ fields, held: null, update: { client_signature: null } })
    ).toBeUndefined()
  })
})

describe('isSigned', () => {
  test('a stored value, as an object or as SQLite text, is a signature; nothing is not', () => {
    expect(isSigned(signature)).toBe(true)
    expect(isSigned(JSON.stringify(signature))).toBe(true)
    expect(isSigned(null)).toBe(false)
    expect(isSigned(undefined)).toBe(false)
    expect(isSigned('')).toBe(false)
  })
})

describe('keepsStoredValue', () => {
  test('the very value stored, in any key order or as JSON text, keeps it', () => {
    const held = { a: 1, b: 'two' }
    expect(keepsStoredValue(held, { b: 'two', a: 1 })).toBe(true)
    expect(keepsStoredValue(JSON.stringify(held), held)).toBe(true)
    expect(keepsStoredValue('completed', 'completed')).toBe(true)
  })

  test('nothing over an empty cell keeps it', () => {
    expect(keepsStoredValue(null, null)).toBe(true)
    expect(keepsStoredValue(undefined, '')).toBe(true)
  })

  test('another value, or any value over an empty cell, changes it', () => {
    expect(keepsStoredValue('sent', 'completed')).toBe(false)
    expect(keepsStoredValue(null, 'completed')).toBe(false)
    expect(keepsStoredValue({ a: 1 }, null)).toBe(false)
  })
  test('a value stored before version 2, resent as a read labels it, keeps it', () => {
    const held = { image: 'k.png', signerName: 'Ann', statement: 'I agree.' }
    expect(keepsStoredValue(held, { ...held, provenance: 'client-asserted' })).toBe(true)
    expect(keepsStoredValue(held, { ...held, provenance: 'other' })).toBe(false)
    expect(
      keepsStoredValue(held, { ...held, signerName: 'Bob', provenance: 'client-asserted' })
    ).toBe(false)
  })
})
