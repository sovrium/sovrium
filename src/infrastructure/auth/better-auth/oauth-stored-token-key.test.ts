/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { oauthStoredTokenKey } from './oauth-stored-token-key'

describe('oauthStoredTokenKey', () => {
  test('is the SHA-256 of the value, base64url without padding', () => {
    // FIPS 180-2 test vector for "abc", re-encoded base64url.
    expect(oauthStoredTokenKey('abc')).toBe('ungWv48Bz-pBQUDeXa4iI7ADYaOWF3qctBD_YfIAFa0')
  })

  test('carries no padding and no standard base64 characters', () => {
    expect(oauthStoredTokenKey('refresh-1')).toMatch(/^[A-Za-z0-9_-]{43}$/)
  })
})
