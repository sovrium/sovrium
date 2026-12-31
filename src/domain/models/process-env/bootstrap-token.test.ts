/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import {
  BootstrapTokenAlreadyUsedError,
  BootstrapTokenClaimSchema,
  BootstrapTokenExpiredError,
  BootstrapTokenNotFoundError,
  BootstrapTokenSchema,
} from './bootstrap-token'

const VALID_HASH = 'a'.repeat(64)

describe('BootstrapTokenSchema', () => {
  test('accepts a 64-char SHA-256 hex digest', () => {
    const value = {
      tokenHash: VALID_HASH,
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      createdAt: new Date(),
    }

    const decoded = Schema.decodeSync(BootstrapTokenSchema)(value)
    expect(decoded.tokenHash.length).toBe(64)
    expect(decoded.usedAt).toBeUndefined()
  })

  test('accepts an optional usedAt', () => {
    const usedAt = new Date()
    const value = {
      tokenHash: VALID_HASH,
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      usedAt,
      createdAt: new Date(),
    }

    const decoded = Schema.decodeSync(BootstrapTokenSchema)(value)
    expect(decoded.usedAt).toEqual(usedAt)
  })

  test('rejects a token hash of the wrong length', () => {
    const value = {
      tokenHash: 'too-short',
      expiresAt: new Date(),
      createdAt: new Date(),
    }

    expect(() => Schema.decodeSync(BootstrapTokenSchema)(value)).toThrow()
  })

  test('rejects a token hash longer than 64 characters', () => {
    const value = {
      tokenHash: 'a'.repeat(65),
      expiresAt: new Date(),
      createdAt: new Date(),
    }

    expect(() => Schema.decodeSync(BootstrapTokenSchema)(value)).toThrow()
  })
})

describe('BootstrapTokenClaimSchema', () => {
  test('accepts a valid claim payload', () => {
    const value = {
      email: 'admin@sovrium.test',
      password: 'a-strong-password',
      name: 'Admin',
    }

    const decoded = Schema.decodeSync(BootstrapTokenClaimSchema)(value)
    expect(decoded.email).toBe('admin@sovrium.test')
  })

  test('rejects a password shorter than 8 characters', () => {
    const value = { email: 'a@b-co.example', password: 'short', name: 'Admin' }
    expect(() => Schema.decodeSync(BootstrapTokenClaimSchema)(value)).toThrow()
  })

  test('rejects an empty name', () => {
    const value = { email: 'a@b-co.example', password: 'longenough', name: '' }
    expect(() => Schema.decodeSync(BootstrapTokenClaimSchema)(value)).toThrow()
  })
})

describe('Bootstrap token errors', () => {
  test('NotFound error carries the hash', () => {
    const err = new BootstrapTokenNotFoundError({ tokenHash: VALID_HASH })
    expect(err._tag).toBe('BootstrapTokenNotFoundError')
    expect(err.tokenHash).toBe(VALID_HASH)
  })

  test('Expired error carries expiresAt', () => {
    const expiresAt = new Date('2020-01-01')
    const err = new BootstrapTokenExpiredError({ expiresAt })
    expect(err._tag).toBe('BootstrapTokenExpiredError')
    expect(err.expiresAt).toEqual(expiresAt)
  })

  test('AlreadyUsed error carries usedAt', () => {
    const usedAt = new Date()
    const err = new BootstrapTokenAlreadyUsedError({ usedAt })
    expect(err._tag).toBe('BootstrapTokenAlreadyUsedError')
    expect(err.usedAt).toEqual(usedAt)
  })
})
