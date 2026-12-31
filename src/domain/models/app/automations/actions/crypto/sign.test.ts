/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { CryptoSignActionSchema } from './sign'

const decode = Schema.decodeUnknownSync(CryptoSignActionSchema)
const step = (props: Record<string, unknown>) => ({
  name: 'signManifest',
  type: 'crypto',
  operator: 'sign',
  props: { data: '{{steps.manifest.text}}', algorithm: 'ed25519', ...props },
})

describe('CryptoSignActionSchema', () => {
  test('accepts a private key read from the environment, with an optional keyId', () => {
    const decoded = decode(step({ privateKey: '$env.BUNDLE_SIGNING_KEY', keyId: 'cloud-2026' }))
    expect(decoded.props.privateKey).toBe('$env.BUNDLE_SIGNING_KEY')
    expect(decoded.props.keyId).toBe('cloud-2026')
  })

  test('refuses a private key written inline', () => {
    expect(() =>
      decode(step({ privateKey: 'nWGxne/9WmC6hEr0kuwsxERJxWl7MmkZcDusAxyuf2A=' }))
    ).toThrow()
    expect(() => decode(step({ privateKey: '{{trigger.data.key}}' }))).toThrow()
  })

  test('accepts only the ed25519 algorithm', () => {
    expect(() =>
      decode(step({ privateKey: '$env.BUNDLE_SIGNING_KEY', algorithm: 'rsa-sha256' }))
    ).toThrow()
  })
})
