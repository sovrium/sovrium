/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterEach, describe, expect, test } from 'bun:test'
import { deriveSubkey } from '@/infrastructure/crypto/root-secret'
import { resolveAuthSecret, weakAuthSecretReason } from './auth-secret'

const saved = process.env['AUTH_SECRET']

afterEach(() => {
  if (saved === undefined) delete process.env['AUTH_SECRET']
  else process.env['AUTH_SECRET'] = saved
})

describe('resolveAuthSecret', () => {
  test('an explicit AUTH_SECRET wins', () => {
    process.env['AUTH_SECRET'] = 'operator-chosen-secret'
    expect(resolveAuthSecret()).toBe('operator-chosen-secret')
  })

  test('the derived secret is the derivation, the same on every call', () => {
    delete process.env['AUTH_SECRET']
    const first = resolveAuthSecret()
    expect(first).toBe(deriveSubkey('sovrium-auth-salt').toString('hex'))
    expect(resolveAuthSecret()).toBe(first)
  })
})

describe('weakAuthSecretReason', () => {
  test('unset or empty is never weak: the secret is derived', () => {
    expect(weakAuthSecretReason(undefined)).toBeUndefined()
    expect(weakAuthSecretReason('')).toBeUndefined()
  })

  test('a value shorter than 32 characters is weak, and the reason never quotes it', () => {
    const reason = weakAuthSecretReason('fournil-2026-pain')
    expect(reason).toContain('32 characters')
    expect(reason).not.toContain('fournil')
  })

  test('a published placeholder is weak whatever its length', () => {
    expect(weakAuthSecretReason('better-auth-secret-12345678901234567890')).toContain('published')
  })

  test('a long random value is not weak', () => {
    expect(weakAuthSecretReason('c2f9a7d4e8b1f06a3d5c7e9b2a4f6d8c0e1b3a5d7f9c2e4a')).toBeUndefined()
  })
})
