/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { parseAdminBootstrapConfig } from './bootstrap-admin'

/**
 * Unit tests for `parseAdminBootstrapConfig` — the pure env-var reader that
 * shapes the bootstrap-admin configuration.
 *
 * Why the role is read at all: an app may name its own roles (`operator`,
 * `engineer`, `customer-admin`), and an admin seeded with a hard-coded
 * `role: 'admin'` authenticates there and is then denied every access-gated
 * page.
 *
 * `parseAdminBootstrapConfig` reads the role from `AUTH_ADMIN_ROLE` (default
 * `'admin'`), and `createAdminUser` passes it to Better Auth's `createUser`.
 *
 * These tests are pure (only `process.env` reads) — no `mock.module()`, no DI
 * needed — so they honor the project's DI-not-mock.module rule trivially.
 */

const ENV_KEYS = [
  'AUTH_ADMIN_EMAIL',
  'AUTH_ADMIN_PASSWORD',
  'AUTH_ADMIN_NAME',
  'AUTH_ADMIN_ROLE',
] as const

describe('parseAdminBootstrapConfig', () => {
  // Snapshot + restore the bootstrap env vars so tests never leak across files.
  const saved: Record<string, string | undefined> = {}

  beforeEach(() => {
    for (const key of ENV_KEYS) {
      saved[key] = process.env[key]
      delete process.env[key]
    }
  })

  afterEach(() => {
    for (const key of ENV_KEYS) {
      if (saved[key] === undefined) {
        delete process.env[key]
      } else {
        process.env[key] = saved[key]
      }
    }
  })

  test('returns undefined when email or password is missing', () => {
    expect(parseAdminBootstrapConfig(process.env)).toBeUndefined()

    process.env.AUTH_ADMIN_EMAIL = 'admin@example.com'
    expect(parseAdminBootstrapConfig(process.env)).toBeUndefined()
  })

  test('reads email, password, and default name', () => {
    process.env.AUTH_ADMIN_EMAIL = 'admin@example.com'
    process.env.AUTH_ADMIN_PASSWORD = 'supersecret123'

    const config = parseAdminBootstrapConfig(process.env)
    expect(config).toMatchObject({
      kind: 'password',
      email: 'admin@example.com',
      password: 'supersecret123',
      name: 'Administrator',
    })
  })

  // ── The seeded role ───────────────────────────────────────────────────────
  test('reads AUTH_ADMIN_ROLE into config.role', () => {
    // GIVEN: a custom-role app seeds its highest-level role via AUTH_ADMIN_ROLE
    process.env.AUTH_ADMIN_EMAIL = 'operator@example.com'
    process.env.AUTH_ADMIN_PASSWORD = 'OperatorPass2026!'
    process.env.AUTH_ADMIN_ROLE = 'operator'

    // WHEN: the bootstrap config is parsed
    const config = parseAdminBootstrapConfig(process.env)

    // THEN: the configured role is carried through (so createAdminUser can seed
    // the admin with the app's own role instead of a hardcoded 'admin')
    expect(config?.role).toBe('operator')
  })

  test("falls back to 'admin' when AUTH_ADMIN_ROLE is unset", () => {
    // GIVEN: an app that does not set AUTH_ADMIN_ROLE
    process.env.AUTH_ADMIN_EMAIL = 'admin@example.com'
    process.env.AUTH_ADMIN_PASSWORD = 'supersecret123'

    // WHEN: the bootstrap config is parsed
    const config = parseAdminBootstrapConfig(process.env)

    // THEN: the role defaults to 'admin' (backward-compatible)
    expect(config?.role).toBe('admin')
  })

  // ── The platform seed (an app hosted on Sovrium Cloud) ────────────────────
  const platform = {
    SOVRIUM_PLATFORM_SSO_ISSUER: 'https://cloud.example.com/api/auth',
    SOVRIUM_PLATFORM_SSO_CLIENT_ID: 'app-client',
    SOVRIUM_PLATFORM_SSO_CLIENT_SECRET: 'app-secret',
  } as const

  test('an admin email with no password and the platform sign-in naming the owner seeds that Cloud user', () => {
    expect(
      parseAdminBootstrapConfig({
        AUTH_ADMIN_EMAIL: 'owner@example.com',
        ...platform,
        SOVRIUM_PLATFORM_SSO_ADMIN_SUBJECT: 'cloud-user-1',
      })
    ).toEqual({
      kind: 'platform-sso',
      email: 'owner@example.com',
      name: 'Administrator',
      role: 'admin',
      subject: 'cloud-user-1',
    })
  })

  test('a password wins over the platform seed', () => {
    expect(
      parseAdminBootstrapConfig({
        AUTH_ADMIN_EMAIL: 'owner@example.com',
        AUTH_ADMIN_PASSWORD: 'supersecret123',
        ...platform,
        SOVRIUM_PLATFORM_SSO_ADMIN_SUBJECT: 'cloud-user-1',
      })?.kind
    ).toBe('password')
  })

  test('no password and no owner subject seeds nobody, as does a malformed platform set', () => {
    expect(parseAdminBootstrapConfig({ AUTH_ADMIN_EMAIL: 'owner@example.com', ...platform })).toBe(
      undefined
    )
    expect(
      parseAdminBootstrapConfig({
        AUTH_ADMIN_EMAIL: 'owner@example.com',
        SOVRIUM_PLATFORM_SSO_ADMIN_SUBJECT: 'cloud-user-1',
      })
    ).toBeUndefined()
  })
})
