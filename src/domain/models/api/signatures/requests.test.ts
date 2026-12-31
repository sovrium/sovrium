/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { signatureRequestResponseSchema } from './requests'

const request = {
  id: '3f2b6a1e-8c4d-4e5f-9a0b-1c2d3e4f5a6b',
  flow: 'employment_contract',
  table: 'contracts',
  recordId: '42',
  status: 'in-progress',
  documentHash: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
  sentAt: '2026-11-02T10:00:00Z',
  expiresAt: '2026-12-02T10:00:00Z',
  sealed: false,
  timestamped: false,
  signers: [
    {
      name: 'employee',
      displayName: 'Ada Lovelace',
      status: 'signed',
      signedAt: '2026-11-02T11:00:00Z',
      verifiedBy: ['email'],
    },
    { name: 'manager', displayName: 'Grace Hopper', status: 'sent', verifiedBy: [] },
  ],
} as const

describe('signatureRequestResponseSchema', () => {
  test('describes a request without any contact detail', () => {
    const decoded = Schema.decodeSync(signatureRequestResponseSchema)(request)
    expect(decoded.signers.map((signer) => Object.keys(signer).includes('email'))).toEqual([
      false,
      false,
    ])
  })

  test('encodes back to the same wire shape', () => {
    const decoded = Schema.decodeSync(signatureRequestResponseSchema)(request)
    expect(Schema.encodeSync(signatureRequestResponseSchema)(decoded)).toEqual(request)
  })

  test('refuses a document hash that is not 64 lowercase hexadecimal characters', () => {
    expect(() =>
      Schema.decodeSync(signatureRequestResponseSchema)({
        ...request,
        documentHash: request.documentHash.toUpperCase(),
      })
    ).toThrow()
  })

  test('refuses a request without the date its links stop working', () => {
    const { expiresAt: _expiresAt, ...withoutExpiry } = request
    expect(() => Schema.decodeUnknownSync(signatureRequestResponseSchema)(withoutExpiry)).toThrow()
  })
})
