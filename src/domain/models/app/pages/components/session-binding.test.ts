/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { SessionFieldSchema, sessionFields } from './session-binding'

describe('SessionFieldSchema', () => {
  test('accepts each resolvable identity field', () => {
    for (const field of ['email', 'name', 'role', 'id'] as const) {
      expect(Schema.decodeSync(SessionFieldSchema)(field)).toBe(field)
    }
  })

  test('rejects a non-identity / sensitive field', () => {
    expect(() => Schema.decodeUnknownSync(SessionFieldSchema)('password')).toThrow()
    expect(() => Schema.decodeUnknownSync(SessionFieldSchema)('token')).toThrow()
  })
})

describe('sessionFields module', () => {
  // A minimal component shape that mixes in the session field, to prove the optional
  // `session` field decodes when present and when absent.
  const WithSession = Schema.Struct({ ...sessionFields })

  test('decodes a component binding session: email', () => {
    const result = Schema.decodeSync(WithSession)({ session: 'email' })
    expect(result.session).toBe('email')
  })

  test('session is optional (absent when omitted)', () => {
    const result = Schema.decodeSync(WithSession)({})
    expect(result.session).toBeUndefined()
  })

  test('rejects an invalid session field', () => {
    expect(() => Schema.decodeUnknownSync(WithSession)({ session: 'secret' })).toThrow()
  })
})
