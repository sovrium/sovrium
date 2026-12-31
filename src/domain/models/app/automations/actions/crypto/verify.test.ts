/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { CryptoVerifyActionSchema } from './verify'

const decode = Schema.decodeUnknownSync(CryptoVerifyActionSchema)
const step = (props: Record<string, unknown>) => ({
  name: 'checkSignature',
  type: 'crypto',
  operator: 'verify',
  props: {
    data: '{{trigger.data.manifest}}',
    signature: '{{trigger.data.signature}}',
    algorithm: 'ed25519',
    ...props,
  },
})

describe('CryptoVerifyActionSchema', () => {
  test('accepts an inline public key', () => {
    expect(
      decode(step({ publicKey: 'O2onvM62pC1io6jQKm8Nc2UyFXcd4kOmOsBIoYtZ2ik=' })).props.publicKey
    ).toBe('O2onvM62pC1io6jQKm8Nc2UyFXcd4kOmOsBIoYtZ2ik=')
  })

  test('accepts a key named among SOVRIUM_BUNDLE_PUBLIC_KEYS', () => {
    expect(decode(step({ keyId: 'cloud-2026' })).props.keyId).toBe('cloud-2026')
  })

  test('requires exactly one of publicKey and keyId', () => {
    expect(() => decode(step({}))).toThrow(/exactly one/)
    expect(() => decode(step({ publicKey: 'O2onvM62', keyId: 'cloud-2026' }))).toThrow(
      /exactly one/
    )
  })
})
