/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  capturedSignatureValue,
  isAcceptableSignatureImage,
  isRecordCaptureFlowName,
  isSignatureEvidenceKey,
  isSignatureNamespaceKey,
  linkSignerName,
  recordCaptureFlowName,
  signatureRequestEvidenceKey,
  signatureEvidenceImageKey,
  statementDigest,
  statementShown,
} from './signature-capture-service'

/** A PNG header declaring `width` x `height`. */
const pngOf = (width: number, height: number, extra = 0): Uint8Array => {
  const bytes = new Uint8Array(33 + extra)
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52])
  const view = new DataView(bytes.buffer)
  view.setUint32(16, width)
  view.setUint32(20, height)
  return bytes
}

describe('isAcceptableSignatureImage', () => {
  test('accepts a PNG within the dimension limits', () => {
    expect(isAcceptableSignatureImage(pngOf(480, 160))).toBe(true)
    expect(isAcceptableSignatureImage(pngOf(2000, 800))).toBe(true)
  })

  test('refuses a PNG wider or taller than the limits', () => {
    expect(isAcceptableSignatureImage(pngOf(2001, 160))).toBe(false)
    expect(isAcceptableSignatureImage(pngOf(480, 801))).toBe(false)
  })

  test('refuses an image larger than 512 KB', () => {
    expect(isAcceptableSignatureImage(pngOf(480, 160, 512 * 1024))).toBe(false)
  })

  test('refuses an empty body, another format, and text posing as a PNG', () => {
    expect(isAcceptableSignatureImage(new Uint8Array())).toBe(false)
    expect(isAcceptableSignatureImage(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe(false)
    expect(
      isAcceptableSignatureImage(new TextEncoder().encode('data:image/png;base64,iVBOR'))
    ).toBe(false)
  })
})

describe('statementDigest', () => {
  test('is the lowercase hex SHA-256 of the statement', () => {
    expect(statementDigest('')).toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'
    )
    expect(statementDigest('I approve.')).toMatch(/^[0-9a-f]{64}$/)
  })
})

describe('statementShown', () => {
  const shown = 'I approve the quote of 4 120 € for Atelier Rousseau.'

  test('answers the resolved statement whose digest was sent', () => {
    expect(statementShown(['Other.', shown], statementDigest(shown))).toBe(shown)
  })

  test('answers nothing when the digest is of text the page never showed', () => {
    const forged = statementDigest('I approve the quote of 1 € for Atelier Rousseau.')
    expect(statementShown([shown], forged)).toBeUndefined()
    expect(statementShown([], statementDigest(shown))).toBeUndefined()
  })
})

describe('signatureEvidenceImageKey', () => {
  test('keeps the image under the evidence namespace, named by its evidence id', () => {
    expect(signatureEvidenceImageKey('0b8e3f0c-1d2e-4f5a-8b9c-0d1e2f3a4b5c')).toBe(
      'signature-evidence/0b8e3f0c-1d2e-4f5a-8b9c-0d1e2f3a4b5c.png'
    )
  })
})

describe('capturedSignatureValue', () => {
  const parts = {
    evidenceId: '0b8e3f0c-1d2e-4f5a-8b9c-0d1e2f3a4b5c',
    image: 'signature-evidence/0b8e3f0c-1d2e-4f5a-8b9c-0d1e2f3a4b5c.png',
    signerName: 'Claude Rousseau',
    signedAt: '2026-11-02T09:00:00.000Z',
    statement: 'I approve.',
    method: 'drawn' as const,
  }

  test('is version 2, identified by the signer’s account, with no document hash', () => {
    const value = capturedSignatureValue({ ...parts, userId: 'user-1' })
    expect(value).toEqual({ version: 2, ...parts, identity: { kind: 'account', userId: 'user-1' } })
    expect('documentHash' in value).toBe(false)
  })

  test('names nobody when the signer is not signed in', () => {
    expect(capturedSignatureValue({ ...parts, userId: undefined }).identity).toEqual({
      kind: 'anonymous',
    })
  })
})

describe('isSignatureEvidenceKey', () => {
  test('names every file a signing request holds, a leading slash included', () => {
    expect(isSignatureEvidenceKey(signatureRequestEvidenceKey('r-1', 'signed.pdf'))).toBe(true)
    expect(isSignatureEvidenceKey('/signature-evidence/requests/r-1/mark-0.png')).toBe(true)
  })

  test('leaves the mark of a capture on a record to follow its record and signer', () => {
    expect(isSignatureEvidenceKey(signatureEvidenceImageKey('e-1'))).toBe(false)
  })

  test('leaves every other key alone, one merely containing the prefix too', () => {
    expect(isSignatureEvidenceKey('contracts/signature-evidence/requests/r/e.png')).toBe(false)
    expect(isSignatureEvidenceKey('signature-evidence.png')).toBe(false)
    expect(isSignatureEvidenceKey('')).toBe(false)
  })
})

describe('isSignatureNamespaceKey', () => {
  test('names a request evidence file and the mark of a capture on a record alike', () => {
    expect(isSignatureNamespaceKey(signatureRequestEvidenceKey('r-1', 'proof.pdf'))).toBe(true)
    expect(isSignatureNamespaceKey(signatureEvidenceImageKey('e-1'))).toBe(true)
    expect(isSignatureNamespaceKey('//signature-evidence/e-1.png')).toBe(true)
    expect(isSignatureNamespaceKey('Signature-Evidence/e-1.png')).toBe(true)
  })

  test('leaves every other key alone, one merely containing the prefix too', () => {
    expect(isSignatureNamespaceKey('contracts/signature-evidence/e-1.png')).toBe(false)
    expect(isSignatureNamespaceKey('signature-evidence.png')).toBe(false)
    expect(isSignatureNamespaceKey('')).toBe(false)
  })
})

describe('recordCaptureFlowName', () => {
  test('names a capture on a record after its field, and is told apart from a declared flow', () => {
    expect(recordCaptureFlowName('client_signature')).toBe('field:client_signature')
    expect(isRecordCaptureFlowName(recordCaptureFlowName('client_signature'))).toBe(true)
    expect(isRecordCaptureFlowName('employment_contract')).toBe(false)
  })
})

describe('linkSignerName', () => {
  test('a typed mark is stored under the name she typed, trimmed', () => {
    expect(
      linkSignerName({ method: 'typed', typedName: '  Ada Lovelace ', displayName: 'A. L.' })
    ).toBe('Ada Lovelace')
  })

  test('a drawn mark is stored under the display name frozen on the request', () => {
    expect(linkSignerName({ method: 'drawn', displayName: 'Ada Lovelace' })).toBe('Ada Lovelace')
  })

  test('a drawn mark ignores a typed name sent alongside it', () => {
    expect(
      linkSignerName({ method: 'drawn', typedName: 'Mallory', displayName: 'Ada Lovelace' })
    ).toBe('Ada Lovelace')
  })

  test('with no recorded name the stored name is empty, never a role key', () => {
    expect(linkSignerName({ method: 'drawn' })).toBe('')
    expect(linkSignerName({ method: 'typed' })).toBe('')
  })
})
