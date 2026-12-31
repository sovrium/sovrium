/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  ERASED_SIGNER_NAME,
  erasedSignature,
  erasedSignatureByEvidence,
} from './signature-erasure-service'

const hers = {
  image: 'k1.png',
  signerName: 'Claude',
  signedAt: '2026-10-07T10:00:00.000Z',
  statement: 'I approve.',
  method: 'drawn',
}

describe('erasedSignature', () => {
  test('a signature whose image she uploaded loses her name and image, and keeps the rest', () => {
    expect(erasedSignature(hers, new Set(['k1.png']))).toEqual({
      ...hers,
      image: null,
      signerName: ERASED_SIGNER_NAME,
    })
  })

  test('reads JSON text as SQLite stores it', () => {
    expect(erasedSignature(JSON.stringify(hers), new Set(['k1.png']))?.['signerName']).toBe(
      ERASED_SIGNER_NAME
    )
  })

  test('leaves a signature somebody else gave, a typed one with no image, and an empty cell', () => {
    const keys = new Set(['other.png'])
    expect(erasedSignature(hers, keys)).toBeUndefined()
    expect(erasedSignature({ ...hers, image: null }, new Set(['k1.png']))).toBeUndefined()
    expect(erasedSignature(null, keys)).toBeUndefined()
    expect(erasedSignature('not json', keys)).toBeUndefined()
  })
})

describe('erasedSignature of a version 2 value', () => {
  test('drops the account id its identity names, and keeps how she was identified', () => {
    const value = {
      version: 2,
      evidenceId: 'e-1',
      image: 'signature-evidence/e-1.png',
      signerName: 'Claude Rousseau',
      signedAt: '2026-11-02T09:00:00.000Z',
      statement: 'I approve.',
      method: 'drawn',
      identity: { kind: 'account', userId: 'user-1' },
    }
    expect(erasedSignature(value, new Set(['signature-evidence/e-1.png']))).toEqual({
      ...value,
      image: null,
      signerName: '[erased]',
      identity: { kind: 'account' },
    })
  })
  test('finds a typed version 2 signature by the account it names, and no one else', () => {
    const typed = {
      version: 2,
      evidenceId: 'e-2',
      image: '',
      signerName: 'Claude Rousseau',
      signedAt: '2026-11-02T09:00:00.000Z',
      statement: 'I approve.',
      method: 'typed',
      identity: { kind: 'account', userId: 'user-1' },
    }
    expect(erasedSignature(typed, new Set(), 'user-1')).toEqual({
      ...typed,
      image: null,
      signerName: '[erased]',
      identity: { kind: 'account' },
    })
    expect(erasedSignature(typed, new Set(), 'user-2')).toBeUndefined()
    expect(erasedSignature(typed, new Set())).toBeUndefined()
  })
})

describe('erasedSignatureByEvidence', () => {
  const flowSigned = {
    version: 2,
    evidenceId: 'e-7',
    image: 'signature-evidence/e-7.png',
    signerName: 'Ada Lovelace',
    signedAt: '2026-11-03T09:00:00.000Z',
    statement: 'I accept the contract.',
    method: 'drawn',
    documentHash: 'a'.repeat(64),
    identity: { kind: 'email-otp' },
  }

  test('redacts the cell recorded as one of her evidence entries, keeping what she agreed to', () => {
    expect(erasedSignatureByEvidence(flowSigned, new Set(['e-7']))).toEqual({
      ...flowSigned,
      image: null,
      signerName: ERASED_SIGNER_NAME,
      identity: { kind: 'email-otp' },
    })
  })

  test('reads a SQLite cell stored as text', () => {
    expect(
      erasedSignatureByEvidence(JSON.stringify(flowSigned), new Set(['e-7']))?.['signerName']
    ).toBe(ERASED_SIGNER_NAME)
  })

  test('leaves a cell recorded as another entry, or with no entry, untouched', () => {
    expect(erasedSignatureByEvidence(flowSigned, new Set(['e-8']))).toBeUndefined()
    expect(erasedSignatureByEvidence({ ...hers }, new Set(['e-7']))).toBeUndefined()
    expect(erasedSignatureByEvidence(null, new Set(['e-7']))).toBeUndefined()
  })
})
