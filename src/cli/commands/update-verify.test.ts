/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { verifyChecksum, verifyRelease, verifySignature } from './update-verify'

describe('verifyChecksum', () => {
  test('the explicit opt-out returns unverified without touching the network', async () => {
    const verified = await verifyChecksum(Buffer.from('x'), {
      checksumUrl: 'https://192.0.2.1/never-fetched',
      stallTimeoutMs: 1,
      insecureSkipChecksum: true,
    })
    expect(verified).toBe(false)
  })
})

describe('verifySignature / verifyRelease', () => {
  test('the explicit opt-out skips the signature without touching the network', async () => {
    const options = { stallTimeoutMs: 1, insecureSkipChecksum: true }
    expect(
      await verifySignature(Buffer.from('x'), {
        ...options,
        signatureUrl: 'https://192.0.2.1/never-fetched.sig',
        keys: [],
      })
    ).toBe(false)
    expect(
      await verifyRelease(Buffer.from('x'), {
        ...options,
        archiveUrl: 'https://192.0.2.1/never-fetched.tar.gz',
      })
    ).toBe(false)
  })
})
