/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { copyFilter, freePort, generateSecrets, hostEnv, VIEWER_GRANT_SQL } from './host-boot'

const fixed = (n: number): Buffer => Buffer.alloc(n, 7)

describe('generateSecrets', () => {
  test('a 64-hex auth secret and passwords with every character class', () => {
    const secrets = generateSecrets(fixed)
    expect(secrets.authSecret).toMatch(/^[0-9a-f]{64}$/)
    for (const pw of [secrets.adminPassword, secrets.seedPassword]) {
      expect(pw).toMatch(/[A-Z]/)
      expect(pw).toMatch(/[a-z]/)
      expect(pw).toMatch(/\d/)
      expect(pw).toMatch(/-/)
    }
  })

  test('fresh per call with the real generator', () => {
    expect(generateSecrets().authSecret).not.toBe(generateSecrets().authSecret)
  })
})

describe('copyFilter', () => {
  test('skips a data dir and installed packages, keeps the rest', () => {
    expect(copyFilter('/t/crm/.sovrium')).toBe(false)
    expect(copyFilter('/t/crm/node_modules')).toBe(false)
    expect(copyFilter('/t/crm/config/tables/deals.yaml')).toBe(true)
    expect(copyFilter('/t/crm/.sovrium-notes.md')).toBe(true)
  })
})

describe('hostEnv', () => {
  const env = hostEnv({
    parent: {
      PATH: '/usr/bin',
      DATABASE_URL: 'postgres://x',
      PORT: '5101',
      AUTH_SECRET: 'parent',
      AUTH_ADMIN_EMAIL: 'parent@x',
      UNDEFINED: undefined,
    },
    host: 'crm',
    root: '/tmp/run',
    clock: '2026-09-24T10:00:00.000Z',
    secrets: generateSecrets(fixed),
    extra: { SOVRIUM_HOST_ACTIONS: '1', SMTP_PORT: '1125' },
    port: 61_234,
  })

  test('carries the host file and the run services, and never pins the bind address', () => {
    expect(env.SOVRIUM_HOST_ACTIONS).toBe('1')
    expect(env.SMTP_PORT).toBe('1125')
    expect(env.HOSTNAME).toBeUndefined()
  })

  test('drops what would point the host elsewhere, keeps the rest', () => {
    expect(env.PATH).toBe('/usr/bin')
    expect(env.DATABASE_URL).toBeUndefined()
    expect('UNDEFINED' in env).toBe(false)
  })

  test('pins the port, the rate-limit window, the clock and the data dir', () => {
    expect(env).toMatchObject({
      NODE_ENV: 'development',
      PORT: '61234',
      BASE_URL: 'http://localhost:61234',
      RATE_LIMIT_WINDOW_SECONDS: '1',
      SOVRIUM_DEV_CLOCK: '2026-09-24T10:00:00.000Z',
      SOVRIUM_DATA_DIR: '/tmp/run/data',
      SOVRIUM_LOCK_DIR: '/tmp/run/lock',
    })
  })

  test('the run generates its own auth, never the parent’s', () => {
    expect(env.AUTH_SECRET).toMatch(/^[0-9a-f]{64}$/)
    expect(env.AUTH_ADMIN_EMAIL).toBe('admin@crm.local')
    expect(env.SOVRIUM_SEED_PASSWORD).toStartWith('Seed-')
  })
})

describe('VIEWER_GRANT_SQL', () => {
  test('is the console specs’ statement, SQLite spelling, bound by parameter', () => {
    expect(VIEWER_GRANT_SQL).toBe("UPDATE auth_user SET role = 'admin-viewer' WHERE email = ?")
  })
})

describe('freePort', () => {
  test('answers a usable port', () => {
    const port = freePort()
    expect(port).toBeGreaterThan(0)
    expect(port).toBeLessThan(65_536)
  })
})
