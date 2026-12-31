/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { signatureValueReadSchema, signatureValueV2Schema, signingContextSchema } from './common'

const v2 = {
  version: 2,
  evidenceId: '3f2b6a1e-8c4d-4e5f-9a0b-1c2d3e4f5a6b',
  image: 'evidence/sig/3f2b6a1e-8c4d-4e5f-9a0b-1c2d3e4f5a6b.png',
  signerName: 'Ada Lovelace',
  signedAt: '2026-11-02T10:00:00.000Z',
  statement: 'I accept the employment contract.',
  method: 'drawn',
  documentHash: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
  identity: { kind: 'email-otp' },
}

describe('signatureValueV2Schema', () => {
  test('accepts a server-authored value', () => {
    expect(Schema.decodeUnknownSync(signatureValueV2Schema)(v2).identity.kind).toBe('email-otp')
  })

  test('accepts an imported value without evidence id', () => {
    const { evidenceId: _evidenceId, ...imported } = v2
    expect(
      Schema.decodeUnknownSync(signatureValueV2Schema)({
        ...imported,
        identity: { kind: 'imported' },
      }).evidenceId
    ).toBeUndefined()
  })

  test('refuses an identity kind outside the list', () => {
    expect(() =>
      Schema.decodeUnknownSync(signatureValueV2Schema)({ ...v2, identity: { kind: 'client' } })
    ).toThrow()
  })
})

describe('signatureValueReadSchema', () => {
  test('reads a value without version as client-asserted', () => {
    const legacy = {
      image: 'sig.png',
      signerName: 'Ada',
      signedAt: '2026-01-01T00:00:00Z',
      statement: 'I agree',
      method: 'typed',
      provenance: 'client-asserted',
    } as const
    expect(Schema.decodeSync(signatureValueReadSchema)(legacy)).toEqual(legacy)
  })
})

describe('signingContextSchema', () => {
  test('accepts what a signing page reads', () => {
    const context = Schema.decodeSync(signingContextSchema)({
      request: {
        id: '3f2b6a1e-8c4d-4e5f-9a0b-1c2d3e4f5a6b',
        flow: 'employment_contract',
        status: 'sent',
        expiresAt: '2026-12-02T10:00:00Z',
      },
      signer: { name: 'employee', displayName: 'Ada Lovelace', status: 'sent' },
      statement: 'I have read and accept Senior engineer.',
      document: {
        url: '/api/signatures/document',
        hash: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        pages: 4,
      },
      verification: { required: ['email'], verified: [] },
      record: { title: 'Senior engineer' },
    })
    expect(context.document.pages).toBe(4)
  })
})
