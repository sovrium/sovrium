/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { base64Url } from '@better-auth/utils/base64'
import { createHash } from '@better-auth/utils/hash'
import { describe, expect, test } from 'bun:test'
import {
  everyStoredFormOf,
  storedVerificationIdentifier,
  VERIFICATION_STORE_IDENTIFIER,
} from './verification-storage'

/** The library's own identifier hash, as `verification-token-storage.ts` computes it. */
const libraryHash = async (identifier: string): Promise<string> =>
  base64Url.encode(
    new Uint8Array(await createHash('SHA-256').digest(new TextEncoder().encode(identifier))),
    { padding: false }
  )

describe('VERIFICATION_STORE_IDENTIFIER', () => {
  test('hashes every identifier but the ones kept as written', () => {
    expect(VERIFICATION_STORE_IDENTIFIER.default).toBe('hashed')
    expect(VERIFICATION_STORE_IDENTIFIER.overrides).toEqual({
      'invitation:': 'plain',
      'delete-account-': 'plain',
      'magic-link:': 'plain',
    })
  })
})

describe('storedVerificationIdentifier', () => {
  test('equals the hash the sign-in library stores', async () => {
    for (const identifier of [
      'reset-password:abc123',
      'sign-in-otp-lea@example.com',
      '2fa-destination-2fa-xyz',
    ]) {
      expect(storedVerificationIdentifier(identifier)).toBe(await libraryHash(identifier))
    }
  })

  test('holds no part of the token it stands for', () => {
    expect(storedVerificationIdentifier('reset-password:secret-token')).not.toContain('secret')
  })

  test('leaves the plain prefixes as written', () => {
    expect(storedVerificationIdentifier('invitation:tok')).toBe('invitation:tok')
    expect(storedVerificationIdentifier('delete-account-tok')).toBe('delete-account-tok')
    // The link plugin files a digest of the token itself: kept as the plugin wrote it.
    expect(storedVerificationIdentifier('magic-link:Zm9vYmFy')).toBe('magic-link:Zm9vYmFy')
  })
})

describe('everyStoredFormOf', () => {
  test('both forms for a hashed identifier, one for a plain one', () => {
    expect(everyStoredFormOf('lea@example.com')).toEqual([
      'lea@example.com',
      storedVerificationIdentifier('lea@example.com'),
    ])
    expect(everyStoredFormOf('invitation:tok')).toEqual(['invitation:tok'])
  })
})
