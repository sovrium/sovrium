/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { CryptoHmacActionSchema } from './hmac'

describe('CryptoHmacActionSchema', () => {
  test('should accept minimal input (input + secret + algorithm)', () => {
    const input = {
      name: 'signIt',
      type: 'crypto',
      operator: 'hmac',
      props: { input: 'payload', secret: 'my-secret', algorithm: 'sha256' },
    }
    const result = Schema.decodeUnknownSync(CryptoHmacActionSchema)(input)
    expect(result.props.algorithm).toBe('sha256')
  })

  test('should accept with encoding', () => {
    const input = {
      name: 'signIt',
      type: 'crypto',
      operator: 'hmac',
      props: {
        input: '{{trigger.data.body}}',
        secret: '{{env.WEBHOOK_SECRET}}',
        algorithm: 'sha512',
        encoding: 'base64',
      },
    }
    const result = Schema.decodeUnknownSync(CryptoHmacActionSchema)(input)
    expect(result.props.encoding).toBe('base64')
  })

  test('should reject md5 algorithm (not supported for HMAC)', () => {
    const input = {
      name: 'signIt',
      type: 'crypto',
      operator: 'hmac',
      props: { input: 'test', secret: 'key', algorithm: 'md5' },
    }
    expect(() => Schema.decodeUnknownSync(CryptoHmacActionSchema)(input)).toThrow()
  })
})
