/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { CryptoHashActionSchema } from './hash'

describe('CryptoHashActionSchema', () => {
  test('should accept minimal input (input + algorithm)', () => {
    const input = {
      name: 'hashIt',
      type: 'crypto',
      operator: 'hash',
      props: { input: 'hello world', algorithm: 'sha256' },
    }
    const result = Schema.decodeUnknownSync(CryptoHashActionSchema)(input)
    expect(result.props.algorithm).toBe('sha256')
  })

  test('should accept with encoding = base64', () => {
    const input = {
      name: 'hashIt',
      type: 'crypto',
      operator: 'hash',
      props: { input: '{{trigger.data.payload}}', algorithm: 'sha512', encoding: 'base64' },
    }
    const result = Schema.decodeUnknownSync(CryptoHashActionSchema)(input)
    expect(result.props.encoding).toBe('base64')
  })

  test('should reject invalid algorithm', () => {
    const input = {
      name: 'hashIt',
      type: 'crypto',
      operator: 'hash',
      props: { input: 'test', algorithm: 'sha1' },
    }
    expect(() => Schema.decodeUnknownSync(CryptoHashActionSchema)(input)).toThrow()
  })
})
