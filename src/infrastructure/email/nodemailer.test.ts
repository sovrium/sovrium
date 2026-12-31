/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, describe, beforeEach, afterEach } from 'bun:test'
import { getEmailConfig, createTransporter, getDefaultFrom } from './nodemailer'

describe('getEmailConfig', () => {
  const originalEnv = process.env

  beforeEach(() => {
    process.env = { ...originalEnv }
  })

  afterEach(() => {
    process.env = originalEnv
  })

  test('returns EmailConfig object with required fields', () => {
    process.env.SMTP_HOST = 'smtp.example.com'
    process.env.SMTP_PORT = '587'
    process.env.SMTP_USER = 'test-user'
    process.env.SMTP_PASS = 'test-pass'

    const config = getEmailConfig()!

    expect(config).toHaveProperty('host')
    expect(config).toHaveProperty('port')
    expect(config).toHaveProperty('secure')
    expect(config).toHaveProperty('auth')
    expect(config).not.toHaveProperty('from')
  })

  test('delegates to getEmailConfigFromEffect', () => {
    process.env.SMTP_HOST = 'smtp.example.com'
    process.env.SMTP_PORT = '587'

    const config = getEmailConfig()!

    expect(config.host).toBe('smtp.example.com')
    expect(config.port).toBe(587)
  })

  test('auth object has user and pass fields', () => {
    process.env.SMTP_HOST = 'smtp.example.com'
    process.env.SMTP_USER = 'test-user'
    process.env.SMTP_PASS = 'test-pass'

    const config = getEmailConfig()!

    expect(config.auth).toHaveProperty('user')
    expect(config.auth).toHaveProperty('pass')
    expect(config.auth.user).toBe('test-user')
    expect(config.auth.pass).toBe('test-pass')
  })
})

describe('createTransporter', () => {
  test('creates transporter with config values', () => {
    const config = {
      host: 'smtp.example.com',
      port: 587,
      secure: false,
      auth: {
        user: 'test-user',
        pass: 'test-pass',
      },
    }

    const transporter = createTransporter(config)

    expect(transporter).toBeDefined()
    expect(transporter.options).toBeDefined()
  })

  test('transporter has host from config', () => {
    const config = {
      host: 'smtp.gmail.com',
      port: 465,
      secure: true,
      auth: {
        user: 'user@example.com',
        pass: 'password',
      },
    }

    const transporter = createTransporter(config)

    expect((transporter.options as Record<string, unknown>).host).toBe('smtp.gmail.com')
  })

  test('transporter has port from config', () => {
    const config = {
      host: 'smtp.example.com',
      port: 2525,
      secure: false,
      auth: {
        user: 'user',
        pass: 'pass',
      },
    }

    const transporter = createTransporter(config)

    expect((transporter.options as Record<string, unknown>).port).toBe(2525)
  })

  test('transporter has secure flag from config', () => {
    const config = {
      host: 'smtp.example.com',
      port: 465,
      secure: true,
      auth: {
        user: 'user',
        pass: 'pass',
      },
    }

    const transporter = createTransporter(config)

    expect((transporter.options as Record<string, unknown>).secure).toBe(true)
  })

  test('transporter has auth credentials from config', () => {
    const config = {
      host: 'smtp.example.com',
      port: 587,
      secure: false,
      auth: {
        user: 'myuser',
        pass: 'mypass',
      },
    }

    const transporter = createTransporter(config)

    expect((transporter.options as Record<string, unknown>).auth).toEqual({
      user: 'myuser',
      pass: 'mypass',
    })
  })
})

describe('createTransporter SMTP timeouts', () => {
  const originalEnv = process.env

  const baseConfig = {
    host: 'smtp.example.com',
    port: 587,
    secure: false,
    auth: { user: 'user', pass: 'pass' },
  }

  beforeEach(() => {
    process.env = { ...originalEnv }
  })

  afterEach(() => {
    process.env = originalEnv
  })

  test('passes requireTLS to the transport, and leaves it off when absent', () => {
    const required = createTransporter({ ...baseConfig, requireTLS: true }).options as Record<
      string,
      unknown
    >
    expect(required.requireTLS).toBe(true)
    const absent = createTransporter(baseConfig).options as Record<string, unknown>
    expect(absent.requireTLS).toBe(false)
  })

  test('applies 10s defaults to connection/greeting/socket timeouts', () => {
    delete process.env.SMTP_CONNECTION_TIMEOUT
    delete process.env.SMTP_GREETING_TIMEOUT
    delete process.env.SMTP_SOCKET_TIMEOUT

    const options = createTransporter(baseConfig).options as Record<string, unknown>

    expect(options.connectionTimeout).toBe(10_000)
    expect(options.greetingTimeout).toBe(10_000)
    expect(options.socketTimeout).toBe(10_000)
  })

  test('honors env overrides for each timeout', () => {
    process.env.SMTP_CONNECTION_TIMEOUT = '3000'
    process.env.SMTP_GREETING_TIMEOUT = '4000'
    process.env.SMTP_SOCKET_TIMEOUT = '5000'

    const options = createTransporter(baseConfig).options as Record<string, unknown>

    expect(options.connectionTimeout).toBe(3000)
    expect(options.greetingTimeout).toBe(4000)
    expect(options.socketTimeout).toBe(5000)
  })

  test('falls back to the default for non-numeric or non-positive overrides', () => {
    process.env.SMTP_CONNECTION_TIMEOUT = 'not-a-number'
    process.env.SMTP_GREETING_TIMEOUT = '0'
    process.env.SMTP_SOCKET_TIMEOUT = '-100'

    const options = createTransporter(baseConfig).options as Record<string, unknown>

    expect(options.connectionTimeout).toBe(10_000)
    expect(options.greetingTimeout).toBe(10_000)
    expect(options.socketTimeout).toBe(10_000)
  })
})

describe('getDefaultFrom', () => {
  test('formats from address with RFC 5322 mailbox format', () => {
    const from = getDefaultFrom()

    // Should follow format: "Display Name" <email@example.com>
    const rfc5322Pattern = /^"[^"]+"\s+<[^@]+@[^>]+>$/
    expect(from).toMatch(rfc5322Pattern)
  })

  test('returns consistent format on multiple calls', () => {
    const from1 = getDefaultFrom()
    const from2 = getDefaultFrom()

    expect(from1).toBe(from2)
    expect(from1).toMatch(/"[^"]+"\s+<[^>]+>/)
  })

  test('includes quotes around name', () => {
    const from = getDefaultFrom()

    expect(from).toMatch(/^"[^"]+"/)
  })

  test('includes angle brackets around email', () => {
    const from = getDefaultFrom()

    expect(from).toMatch(/<[^>]+>$/)
  })

  test('name and email are properly separated', () => {
    const from = getDefaultFrom()

    // Format: "Name" <email> - name and email should be distinct parts
    const parts = from.match(/^"([^"]+)"\s+<([^>]+)>$/)
    expect(parts).not.toBeNull()
    expect(parts![1]).toBeTruthy() // Name part exists
    expect(parts![2]).toBeTruthy() // Email part exists
    expect(parts![2]).toContain('@') // Email has @ symbol
  })

  describe('display name precedence', () => {
    const saved = { name: process.env.SMTP_FROM_NAME, from: process.env.SMTP_FROM }
    const restore = () => {
      if (saved.name === undefined) delete process.env.SMTP_FROM_NAME
      else process.env.SMTP_FROM_NAME = saved.name
      if (saved.from === undefined) delete process.env.SMTP_FROM
      else process.env.SMTP_FROM = saved.from
    }

    test('SMTP_FROM_NAME wins over the app name', () => {
      process.env.SMTP_FROM_NAME = 'Ops Desk'
      process.env.SMTP_FROM = 'ops@acme.test'
      expect(getDefaultFrom('acme')).toBe('"Ops Desk" <ops@acme.test>')
      restore()
    })

    test('the app name is used when SMTP_FROM_NAME is unset', () => {
      delete process.env.SMTP_FROM_NAME
      process.env.SMTP_FROM = 'ops@acme.test'
      expect(getDefaultFrom('acme')).toBe('"acme" <ops@acme.test>')
      restore()
    })

    test('Sovrium only when neither is known', () => {
      delete process.env.SMTP_FROM_NAME
      process.env.SMTP_FROM = 'ops@acme.test'
      expect(getDefaultFrom()).toBe('"Sovrium" <ops@acme.test>')
      expect(getDefaultFrom('  ')).toBe('"Sovrium" <ops@acme.test>')
      restore()
    })

    test('an angle bracket, a control or a bidirectional control never reaches the name', () => {
      delete process.env.SMTP_FROM_NAME
      process.env.SMTP_FROM = 'ops@acme.test'
      expect(getDefaultFrom('Bank <a@b.example>')).toBe('"Bank a@b.example" <ops@acme.test>')
      expect(getDefaultFrom('Acme\u202Egnp.exe')).toBe('"Acmegnp.exe" <ops@acme.test>')
      expect(getDefaultFrom('Ac\u0000me\u0085\u007f')).toBe('"Acme" <ops@acme.test>')
      expect(getDefaultFrom('\u2066<>\u2069')).toBe('"Sovrium" <ops@acme.test>')
      const long = 'A'.repeat(500)
      expect(getDefaultFrom(long)).toBe(`"${long}" <ops@acme.test>`)
      restore()
    })

    test('the operator name is cleaned the same way', () => {
      process.env.SMTP_FROM_NAME = 'Ops <desk@evil.test>\u202E'
      process.env.SMTP_FROM = 'ops@acme.test'
      expect(getDefaultFrom('acme')).toBe('"Ops desk@evil.test" <ops@acme.test>')
      restore()
    })

    test('a quote or line break cannot escape the display name', () => {
      delete process.env.SMTP_FROM_NAME
      process.env.SMTP_FROM = 'ops@acme.test'
      expect(getDefaultFrom('a"b\r\nBcc: x@y')).toBe('"abBcc: x@y" <ops@acme.test>')
      restore()
    })
  })
})
