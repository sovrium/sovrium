/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  recordCaptureFlowName,
  signatureEvidenceImageKey,
  signatureRequestEvidenceKey,
} from './signature-capture-service'
import { signatureFileField, signatureFileOf } from './signature-file-owner-service'

const signedKey = signatureRequestEvidenceKey('r-1', 'signed.pdf')

describe('signatureFileOf', () => {
  test('reads the request and the file it is to it', () => {
    expect(signatureFileOf(signedKey)).toEqual({ requestId: 'r-1', kind: 'signed-document' })
    expect(signatureFileOf(signatureRequestEvidenceKey('r-1', 'proof.pdf'))).toEqual({
      requestId: 'r-1',
      kind: 'proof-file',
    })
    expect(signatureFileOf(signatureEvidenceImageKey('e-1'))).toEqual({
      requestId: 'e-1',
      kind: 'record-mark',
    })
  })

  test('reads every spelling of a key as the same file', () => {
    expect(signatureFileOf('Signature-Evidence/Requests/R-1/SIGNED.PDF')).toEqual({
      requestId: 'r-1',
      kind: 'signed-document',
    })
    expect(signatureFileOf(`/${signedKey}`)?.kind).toBe('signed-document')
  })

  test('says no kind for a file written for no field', () => {
    for (const name of ['document.pdf', 'evidence.json', 'mark-0.png', 'nested/signed.pdf']) {
      expect(signatureFileOf(signatureRequestEvidenceKey('r-1', name))).toEqual({
        requestId: 'r-1',
        kind: undefined,
      })
    }
  })

  test('answers nothing for a key naming no request', () => {
    for (const key of [
      'signature-evidence/requests/r-1',
      'signature-evidence/requests//signed.pdf',
      'signature-evidence/notes/e-1.png',
      'signature-evidence/e-1.pdf',
      'signature-evidence/.png',
      'contracts/signature-evidence/e-1.png',
    ]) {
      expect(signatureFileOf(key)).toBeUndefined()
    }
  })
})

describe('signatureFileField', () => {
  const flows = [
    {
      name: 'contract',
      table: 'contracts',
      output: { signedFile: 'signed_pdf', proofFile: 'proof_pdf' },
    },
  ]
  const request = { flowName: 'contract', tableName: 'contracts' }

  test('names the output field of the flow, or the field the mark was given in', () => {
    expect(signatureFileField(flows, request, 'signed-document')).toBe('signed_pdf')
    expect(signatureFileField(flows, request, 'proof-file')).toBe('proof_pdf')
    const capture = { flowName: recordCaptureFlowName('approval'), tableName: 'quotes' }
    expect(signatureFileField(undefined, capture, 'record-mark')).toBe('approval')
  })

  test('names none when the flow is no longer declared, or declared on another table', () => {
    expect(signatureFileField(undefined, request, 'signed-document')).toBeUndefined()
    expect(
      signatureFileField(flows, { ...request, tableName: 'quotes' }, 'proof-file')
    ).toBeUndefined()
  })

  test('names none for a kind such a request never writes', () => {
    expect(signatureFileField(flows, request, 'record-mark')).toBeUndefined()
    const capture = { flowName: recordCaptureFlowName('approval'), tableName: 'contracts' }
    expect(signatureFileField(flows, capture, 'signed-document')).toBeUndefined()
  })
})
