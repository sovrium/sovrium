/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  importedSignatureValue,
  signatureClientWriteRefusal,
  signatureColumnsOf,
  signatureFlowOutputRefusal,
  signatureForRead,
  signatureKeptRefusal,
  signatureShapeRefusal,
} from './signature-value-validation'

const complete = {
  image: 'a1b2-signature.png',
  signerName: 'Claude Rousseau',
  statement: 'I approve the quote of 4 120 €.',
  method: 'drawn' as const,
}

const NOW = '2026-11-02T10:00:00.000Z'

describe('importedSignatureValue', () => {
  test('a seeded signature is stored as version 2, imported, with no evidence id', () => {
    const value = importedSignatureValue(complete, NOW)
    expect(value).toEqual({
      version: 2,
      ...complete,
      signedAt: NOW,
      identity: { kind: 'imported' },
    })
    expect(value !== undefined && 'evidenceId' in value).toBe(false)
  })

  test('keeps the instant the seed gives, and reads a value stored as JSON text', () => {
    const signedAt = '2026-09-30T14:05:00.000Z'
    expect(importedSignatureValue({ ...complete, signedAt }, NOW)?.signedAt).toBe(signedAt)
    expect(importedSignatureValue(JSON.stringify(complete), NOW)?.image).toBe(complete.image)
  })

  test('a version 2 value carried over keeps its parts and becomes imported', () => {
    const carried = {
      version: 2,
      evidenceId: 'e-1',
      ...complete,
      signedAt: NOW,
      identity: { kind: 'account', userId: 'u-1' },
    }
    expect(importedSignatureValue(carried, NOW)?.identity).toEqual({ kind: 'imported' })
  })

  test('a bare string, a missing part, a part of the wrong kind or another method is refused', () => {
    const { image, signerName, statement, method } = complete
    const refused: readonly unknown[] = [
      'Claude Rousseau',
      null,
      { signerName, statement, method },
      { image, statement, method },
      { image, signerName, method },
      { image, signerName, statement },
      { image, signerName: 42, statement, method },
      { image, signerName, statement, method: 'stamped' },
      { ...complete, image: '' },
    ]
    for (const value of refused) expect(importedSignatureValue(value, NOW)).toBeUndefined()
  })
})

describe('signatureForRead', () => {
  test('labels a value stored before version 2 client-asserted', () => {
    const stored = { ...complete, signedAt: NOW }
    expect(signatureForRead(stored)).toEqual({ ...stored, provenance: 'client-asserted' })
    expect(signatureForRead(JSON.stringify(stored))).toEqual({
      ...stored,
      provenance: 'client-asserted',
    })
  })

  test('returns a version 2 value as stored, and an empty cell as it is', () => {
    const v2 = { version: 2, ...complete, signedAt: NOW, identity: { kind: 'imported' } }
    expect(signatureForRead(v2)).toEqual(v2)
    expect(signatureForRead(null)).toBeNull()
    expect(signatureForRead(undefined)).toBeUndefined()
  })
})

describe('signatureColumnsOf', () => {
  test('lists the signature columns only', () => {
    expect(
      signatureColumnsOf([
        { name: 'client', type: 'single-line-text' },
        { name: 'client_signature', type: 'signature' },
        { name: 'witness_signature', type: 'signature' },
      ])
    ).toEqual(['client_signature', 'witness_signature'])
  })
})

describe('refusals', () => {
  test('each names the field, and the write-once one keeps its exact wording', () => {
    expect(signatureKeptRefusal('client_signature').message).toBe(
      'client_signature is already signed and cannot be changed'
    )
    expect(signatureShapeRefusal('client_signature').message).toContain('client_signature')
    expect(signatureClientWriteRefusal('client_signature', 2).details).toEqual([
      {
        record: 2,
        field: 'client_signature',
        error: 'A signature is given through the signing route only',
      },
    ])
    expect(signatureFlowOutputRefusal('signing_status').message).toContain('signing_status')
  })
})
