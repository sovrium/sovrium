/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHash, randomBytes } from 'node:crypto'
import { describe, expect, test } from 'bun:test'
import { computeCodeChallenge, generateCodeVerifier, generateOAuthState } from './pkce'

const BASE64URL_PATTERN = /^[A-Za-z0-9_-]+$/

describe('generateCodeVerifier', () => {
  test('returns 43-character base64url string (RFC 7636 minimum)', () => {
    const verifier = generateCodeVerifier(randomBytes)
    expect(verifier).toHaveLength(43)
    expect(BASE64URL_PATTERN.test(verifier)).toBe(true)
  })

  test('produces different values on each call (randomness)', () => {
    const samples = new Set<string>()
    // 100 samples; collision probability is astronomically low (32 bytes of entropy)
    for (let i = 0; i < 100; i++) {
      samples.add(generateCodeVerifier(randomBytes))
    }
    expect(samples.size).toBe(100)
  })

  test('output contains no `+`, `/`, or `=` characters (base64url, not base64)', () => {
    const verifier = generateCodeVerifier(randomBytes)
    expect(verifier.includes('+')).toBe(false)
    expect(verifier.includes('/')).toBe(false)
    expect(verifier.includes('=')).toBe(false)
  })
})

describe('computeCodeChallenge', () => {
  describe('plain method', () => {
    test('returns the verifier unchanged', () => {
      const verifier = 'some-arbitrary-string-1234567890'
      expect(computeCodeChallenge(verifier, 'plain')).toBe(verifier)
    })

    test('handles empty string (degenerate but well-defined)', () => {
      expect(computeCodeChallenge('', 'plain')).toBe('')
    })
  })

  describe('S256 method', () => {
    test('returns SHA-256 hash of the verifier as base64url', () => {
      const verifier = 'fixed-input-for-deterministic-test'
      const challenge = computeCodeChallenge(verifier, 'S256')

      // Independently compute the expected hash to verify behavior
      const expected = createHash('sha256')
        .update(verifier)
        .digest('base64')
        .replaceAll('+', '-')
        .replaceAll('/', '_')
        .replaceAll('=', '')

      expect(challenge).toBe(expected)
    })

    test('produces 43-character base64url output (SHA-256 is 32 bytes)', () => {
      const challenge = computeCodeChallenge(generateCodeVerifier(randomBytes), 'S256')
      expect(challenge).toHaveLength(43)
      expect(BASE64URL_PATTERN.test(challenge)).toBe(true)
    })

    test('produces different challenges for different verifiers', () => {
      const a = computeCodeChallenge('verifier-a', 'S256')
      const b = computeCodeChallenge('verifier-b', 'S256')
      expect(a).not.toBe(b)
    })

    test('is deterministic for the same input', () => {
      const verifier = 'stable-input'
      expect(computeCodeChallenge(verifier, 'S256')).toBe(computeCodeChallenge(verifier, 'S256'))
    })

    test('output contains no base64 padding or non-url-safe characters', () => {
      const challenge = computeCodeChallenge('any-input', 'S256')
      expect(challenge.includes('+')).toBe(false)
      expect(challenge.includes('/')).toBe(false)
      expect(challenge.includes('=')).toBe(false)
    })
  })
})

describe('generateOAuthState', () => {
  test('returns 43-character base64url string', () => {
    const state = generateOAuthState(randomBytes)
    expect(state).toHaveLength(43)
    expect(BASE64URL_PATTERN.test(state)).toBe(true)
  })

  test('produces different values on each call', () => {
    const samples = new Set<string>()
    for (let i = 0; i < 100; i++) {
      samples.add(generateOAuthState(randomBytes))
    }
    expect(samples.size).toBe(100)
  })
})
