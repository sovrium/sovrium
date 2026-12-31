/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { SignatureFieldSchema } from './signature-field'

const decode = Schema.decodeUnknownSync(SignatureFieldSchema)

describe('SignatureFieldSchema', () => {
  test('decodes a signature field with its bucket', () => {
    expect(
      decode({ id: 7, name: 'client_signature', type: 'signature', bucket: 'signatures' })
    ).toEqual({ id: 7, name: 'client_signature', type: 'signature', bucket: 'signatures' })
  })

  test('decodes a signature field that uses the system bucket', () => {
    expect(decode({ id: 1, name: 'approval', type: 'signature' }).bucket).toBeUndefined()
  })

  test('refuses another type literal', () => {
    expect(() => decode({ id: 1, name: 'approval', type: 'signatures' })).toThrow()
  })
})
