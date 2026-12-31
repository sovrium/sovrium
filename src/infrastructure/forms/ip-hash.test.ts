/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { deriveSubkey } from '@/infrastructure/crypto/root-secret'
import { hashIp, resolveIpHashSalt } from '@/infrastructure/forms/ip-hash'

/**
 * The submitter-IP salt is DERIVED, not configured (a forms spec, S5).
 *
 * A configured salt with a process-lifetime random fallback when unset would
 * make the default install re-key its whole submission ledger on every
 * restart. The salt comes from the persisted root secret, which makes it install-unique,
 * stable across restarts, and free of configuration.
 *
 * These tests pin the three properties that make that substitution safe: the
 * shape callers depend on, stability within a run, and domain separation from
 * the auth signing secret. `SOVRIUM_ENCRYPTION_KEY` is supplied so the
 * derivation never touches the filesystem — a unit test must not provision a
 * key file into the developer's data directory.
 */

const ROOT_SECRET_ENV = 'SOVRIUM_ENCRYPTION_KEY'
const TEST_ROOT_SECRET = 'ip-hash-unit-test-root-secret-0123456789abcdef'

/** The salt `resolveAuthSecret` derives — the neighbour this one must not equal. */
const AUTH_SALT_PURPOSE = 'sovrium-auth-salt'

const HEX_64 = /^[0-9a-f]{64}$/

const savedRootSecret = process.env[ROOT_SECRET_ENV]

describe('resolveIpHashSalt', () => {
  beforeAll(() => {
    process.env[ROOT_SECRET_ENV] = TEST_ROOT_SECRET
  })

  afterAll(() => {
    if (savedRootSecret === undefined) {
      delete process.env[ROOT_SECRET_ENV]
    } else {
      process.env[ROOT_SECRET_ENV] = savedRootSecret
    }
  })

  test('derives 64 lowercase hex characters', () => {
    expect(resolveIpHashSalt()).toMatch(HEX_64)
  })

  test('returns the same salt on every call — hashes stay comparable within a run', () => {
    expect(resolveIpHashSalt()).toBe(resolveIpHashSalt())
  })

  test('is domain-separated from the auth signing secret', () => {
    // Same root secret, different scrypt purpose: a weakness in one derived
    // key must not become a weakness in the other.
    expect(resolveIpHashSalt()).not.toBe(deriveSubkey(AUTH_SALT_PURPOSE).toString('hex'))
  })
})

describe('hashIp', () => {
  test('returns 64 lowercase hex characters', () => {
    expect(hashIp('a-salt', '203.0.113.7')).toMatch(HEX_64)
  })

  test('distinguishes two addresses under the same salt', () => {
    expect(hashIp('a-salt', '203.0.113.7')).not.toBe(hashIp('a-salt', '203.0.113.8'))
  })

  test('distinguishes the same address under two salts — rotation re-keys the ledger', () => {
    expect(hashIp('a-salt', '203.0.113.7')).not.toBe(hashIp('b-salt', '203.0.113.7'))
  })

  test('hashes an empty address so the ledger column is never NULL', () => {
    expect(hashIp('a-salt', '')).toMatch(HEX_64)
  })
})
