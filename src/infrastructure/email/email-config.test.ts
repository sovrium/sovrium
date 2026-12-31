/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, describe, beforeEach, afterEach } from 'bun:test'
import { getEmailConfigFromEffect } from './email-config'

/** The resolved config for one SMTP environment, on top of the test's copy. */
const configFor = (env: Readonly<Record<string, string>>) => {
  delete process.env.SMTP_SECURE
  delete process.env.SMTP_ALLOW_PLAINTEXT
  process.env.SMTP_PORT = '587'
  Object.assign(process.env, env)
  return getEmailConfigFromEffect().config!
}

describe('getEmailConfigFromEffect', () => {
  const originalEnv = process.env

  beforeEach(() => {
    // Reset environment before each test
    process.env = { ...originalEnv }
  })

  afterEach(() => {
    // Restore environment after each test
    process.env = originalEnv
  })

  test('returns production SMTP config when SMTP_HOST is set', () => {
    process.env.SMTP_HOST = 'smtp.example.com'
    process.env.SMTP_PORT = '587'
    process.env.SMTP_USER = 'test-user'
    process.env.SMTP_PASS = 'test-pass'
    process.env.SMTP_FROM = 'noreply@example.com'
    process.env.SMTP_FROM_NAME = 'Test App'

    const result = getEmailConfigFromEffect()

    expect(result.configured).toBe(true)
    expect(result.config).toEqual({
      host: 'smtp.example.com',
      port: 587,
      secure: false,
      requireTLS: true,
      auth: {
        user: 'test-user',
        pass: 'test-pass',
      },
    })
  })

  test('uses default port 587 when SMTP_PORT not set', () => {
    process.env.SMTP_HOST = 'smtp.example.com'

    const config = getEmailConfigFromEffect().config!

    expect(config.port).toBe(587)
    expect(config.secure).toBe(false)
  })

  test('sets secure=true when port is 465', () => {
    process.env.SMTP_HOST = 'smtp.example.com'
    process.env.SMTP_PORT = '465'

    const config = getEmailConfigFromEffect().config!

    expect(config.port).toBe(465)
    expect(config.secure).toBe(true)
  })

  test('respects SMTP_SECURE env variable', () => {
    process.env.SMTP_HOST = 'smtp.example.com'
    process.env.SMTP_PORT = '587'
    process.env.SMTP_SECURE = 'true'

    const config = getEmailConfigFromEffect().config!

    expect(config.secure).toBe(true)
  })

  test('SMTP_SECURE=false overrides port 465 auto-detection', () => {
    process.env.SMTP_HOST = 'smtp.example.com'
    process.env.SMTP_PORT = '465'
    process.env.SMTP_SECURE = 'false'

    const config = getEmailConfigFromEffect().config!

    expect(config.secure).toBe(true) // Port 465 takes precedence
  })

  test('carries no sender: it is resolved per message by getDefaultFrom', () => {
    process.env.SMTP_HOST = 'smtp.example.com'

    const config = getEmailConfigFromEffect().config!

    expect(config).not.toHaveProperty('from')
  })

  test('uses empty auth credentials when not set', () => {
    process.env.SMTP_HOST = 'smtp.example.com'

    const config = getEmailConfigFromEffect().config!

    expect(config.auth.user).toBe('')
    expect(config.auth.pass).toBe('')
  })

  test('reports email disabled (no config) when SMTP_HOST not set (development)', () => {
    delete process.env.SMTP_HOST
    process.env.NODE_ENV = 'development'

    const result = getEmailConfigFromEffect()

    expect(result.configured).toBe(false)
    expect(result.config).toBeUndefined()
  })

  test('parses SMTP_PORT as number', () => {
    process.env.SMTP_HOST = 'smtp.example.com'
    process.env.SMTP_PORT = '2525'

    const config = getEmailConfigFromEffect().config!

    expect(config.port).toBe(2525)
    expect(typeof config.port).toBe('number')
  })

  test('parses SMTP_SECURE as boolean true', () => {
    process.env.SMTP_HOST = 'smtp.example.com'
    process.env.SMTP_SECURE = 'true'

    const config = getEmailConfigFromEffect().config!

    expect(config.secure).toBe(true)
  })

  test('parses SMTP_SECURE as boolean false', () => {
    process.env.SMTP_HOST = 'smtp.example.com'
    process.env.SMTP_SECURE = 'false'

    const config = getEmailConfigFromEffect().config!

    expect(config.secure).toBe(false)
  })

  test('handles missing SMTP_HOST in production (email disabled, no config)', () => {
    delete process.env.SMTP_HOST
    process.env.NODE_ENV = 'production'

    const result = getEmailConfigFromEffect()

    // Email is disabled — no fallback transport.
    expect(result.configured).toBe(false)
    expect(result.config).toBeUndefined()
  })

  describe('requireTLS: a connection that is not TLS from the first byte must upgrade', () => {
    test('a remote host on 587 without SMTP_SECURE requires STARTTLS', () => {
      expect(configFor({ SMTP_HOST: 'smtp.example.com' }).requireTLS).toBe(true)
    })

    test('the wildcard address 0.0.0.0 is not loopback and requires STARTTLS', () => {
      expect(configFor({ SMTP_HOST: '0.0.0.0' }).requireTLS).toBe(true)
    })

    test('a loopback host is exempt', () => {
      for (const host of ['127.0.0.1', 'localhost', '::1']) {
        expect(configFor({ SMTP_HOST: host }).requireTLS).toBe(false)
      }
    })

    test('a connection that is TLS from the first byte needs no upgrade', () => {
      expect(configFor({ SMTP_HOST: 'smtp.example.com', SMTP_PORT: '465' }).requireTLS).toBe(false)
      expect(configFor({ SMTP_HOST: 'smtp.example.com', SMTP_SECURE: 'true' }).requireTLS).toBe(
        false
      )
    })

    test('SMTP_ALLOW_PLAINTEXT=1 or true lifts the requirement', () => {
      expect(
        configFor({ SMTP_HOST: 'smtp.example.com', SMTP_ALLOW_PLAINTEXT: '1' }).requireTLS
      ).toBe(false)
      expect(
        configFor({ SMTP_HOST: 'smtp.example.com', SMTP_ALLOW_PLAINTEXT: ' TRUE ' }).requireTLS
      ).toBe(false)
    })
  })
})
