/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { evidenceFileSchema } from './evidence'

const zeros = '0'.repeat(64)

describe('evidenceFileSchema', () => {
  test('accepts an evidence file with a chained log and an erased signer', () => {
    const file = Schema.decodeSync(evidenceFileSchema)({
      version: 1,
      request: {
        id: '3f2b6a1e-8c4d-4e5f-9a0b-1c2d3e4f5a6b',
        flow: 'employment_contract',
        basis: 'legal-obligation',
        keepUntil: '2032-11-02T10:00:00Z',
      },
      document: {
        algorithm: 'sha-256',
        hash: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        pages: 4,
      },
      statements: { employee: 'I have read and accept Senior engineer.' },
      signers: [
        {
          name: 'employee',
          identity: { kind: 'email-otp' },
          contactCommitment: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
          erased: true,
        },
      ],
      events: [
        {
          seq: 1,
          type: 'sent',
          at: '2026-11-02T10:00:00Z',
          data: {},
          prevHash: zeros,
          hash: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        },
        {
          seq: 2,
          type: 'erased',
          at: '2027-01-02T10:00:00Z',
          signer: 'employee',
          data: {},
          prevHash: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
          hash: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        },
      ],
      head: { hash: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' },
    })
    expect(file.events).toHaveLength(2)
  })

  test('refuses an evidence file of another version', () => {
    expect(() => Schema.decodeUnknownSync(evidenceFileSchema)({ version: 2 })).toThrow()
  })
})
