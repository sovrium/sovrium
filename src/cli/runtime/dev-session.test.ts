/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtemp, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import {
  DEV_ADMIN_PASSWORD,
  devAdminEmail,
  devDataDir,
  devOpenUrl,
  devSessionPath,
  externalDatabaseRefusal,
  offLoopbackRefusal,
  readDevSession,
  resolveDevPassword,
  writeDevSession,
} from './dev-session'

describe('devDataDir', () => {
  test('is .sovrium/dev under the project directory', () => {
    expect(devDataDir('/home/me/crm')).toBe('/home/me/crm/.sovrium/dev')
  })
})

describe('devAdminEmail', () => {
  test('names the admin after the app', () => {
    expect(devAdminEmail('crm')).toBe('admin@crm.local')
  })

  test('drops an npm scope and turns every other character into a dash', () => {
    expect(devAdminEmail('@acme/crm.app')).toBe('admin@crm-app.local')
    expect(devAdminEmail('My  CRM!!')).toBe('admin@my-crm.local')
  })

  test('never yields an empty host', () => {
    expect(devAdminEmail('!!!')).toBe('admin@app.local')
  })
})

describe('resolveDevPassword', () => {
  test('uses the default when the variable is unset or empty', () => {
    expect(resolveDevPassword({}, 8)).toEqual({ password: DEV_ADMIN_PASSWORD, source: 'default' })
    expect(resolveDevPassword({ SOVRIUM_DEV_PASSWORD: '' }, 8)).toEqual({
      password: DEV_ADMIN_PASSWORD,
      source: 'default',
    })
  })

  test('lets an ambient value win', () => {
    expect(resolveDevPassword({ SOVRIUM_DEV_PASSWORD: 'Orchard-Lantern-58' }, 8)).toEqual({
      password: 'Orchard-Lantern-58',
      source: 'env',
    })
  })

  test('refuses a password shorter than the app minimum, naming the variable', () => {
    const resolution = resolveDevPassword({ SOVRIUM_DEV_PASSWORD: 'short' }, 8)
    expect('refusal' in resolution && resolution.refusal).toContain('SOVRIUM_DEV_PASSWORD')
  })
})

describe('offLoopbackRefusal', () => {
  test('refuses an app people sign in to, off loopback, with the published password', () => {
    for (const host of ['0.0.0.0', '192.168.1.20', '::']) {
      const refusal = offLoopbackRefusal({ SOVRIUM_BIND_HOST: host }, 'default', true)
      expect(refusal).toContain('SOVRIUM_DEV_PASSWORD')
      expect(refusal).not.toContain(DEV_ADMIN_PASSWORD)
    }
  })

  test('serves on loopback, with a password of the developer, or with no sign-in', () => {
    for (const host of [undefined, 'localhost', '127.0.0.1', '127.4.5.6', '::1', '[::1]'])
      expect(offLoopbackRefusal({ SOVRIUM_BIND_HOST: host }, 'default', true)).toBeUndefined()
    expect(offLoopbackRefusal({ SOVRIUM_BIND_HOST: '0.0.0.0' }, 'env', true)).toBeUndefined()
    expect(offLoopbackRefusal({ SOVRIUM_BIND_HOST: '0.0.0.0' }, 'default', false)).toBeUndefined()
  })
  test('refuses a socket, a declared proxy and a public BASE_URL, naming the variable to unset', () => {
    const roads: ReadonlyArray<readonly [Record<string, string>, string]> = [
      [{ SOVRIUM_LISTEN_UNIX: '/run/crm.sock' }, 'SOVRIUM_LISTEN_UNIX'],
      [{ TRUSTED_PROXY_HOPS: '1' }, 'TRUSTED_PROXY_HOPS'],
      [{ BASE_URL: 'https://crm.example.com' }, 'BASE_URL'],
    ]
    for (const [env, variable] of roads) {
      const refusal = offLoopbackRefusal(env, 'default', true)
      expect(refusal).toContain(`${variable}=`)
      expect(refusal).toContain(`or unset ${variable}.`)
      expect(refusal).toContain('nothing was created')
      expect(refusal).not.toContain(DEV_ADMIN_PASSWORD)
      expect(offLoopbackRefusal(env, 'env', true)).toBeUndefined()
      expect(offLoopbackRefusal(env, 'default', false)).toBeUndefined()
    }
  })

  test('names the first road in order: bind address, socket, proxy, address', () => {
    const all = {
      SOVRIUM_LISTEN_UNIX: '/run/crm.sock',
      TRUSTED_PROXY_HOPS: '2',
      BASE_URL: 'https://crm.example.com',
    }
    expect(offLoopbackRefusal(all, 'default', true)).toContain('SOVRIUM_LISTEN_UNIX=')
    expect(offLoopbackRefusal({ ...all, SOVRIUM_BIND_HOST: '0.0.0.0' }, 'default', true)).toContain(
      'SOVRIUM_BIND_HOST='
    )
  })

  test('a loopback BASE_URL or no proxy changes nothing', () => {
    for (const url of ['http://localhost:3000', 'http://127.0.0.1:4000', 'http://[::1]:5000'])
      expect(offLoopbackRefusal({ BASE_URL: url }, 'default', true)).toBeUndefined()
    expect(offLoopbackRefusal({ TRUSTED_PROXY_HOPS: '0' }, 'default', true)).toBeUndefined()
  })
  test('an address it cannot read, or a SOVRIUM_BASE_URL off loopback, is published', () => {
    const roads: ReadonlyArray<readonly [Record<string, string>, string]> = [
      [{ BASE_URL: 'crm.example.com' }, 'BASE_URL'],
      [{ SOVRIUM_BASE_URL: 'https://crm.example.com' }, 'SOVRIUM_BASE_URL'],
      [{ SOVRIUM_BASE_URL: 'crm.example.com' }, 'SOVRIUM_BASE_URL'],
      [
        { BASE_URL: 'http://localhost:3000', SOVRIUM_BASE_URL: 'https://crm.example.com' },
        'SOVRIUM_BASE_URL',
      ],
      [{ BASE_URL: 'crm.example.com', SOVRIUM_BASE_URL: 'https://crm.example.com' }, 'BASE_URL'],
    ]
    for (const [env, variable] of roads) {
      const refusal = offLoopbackRefusal(env, 'default', true)
      expect(refusal).toContain(`or unset ${variable}.`)
      expect(refusal).not.toContain(DEV_ADMIN_PASSWORD)
      expect(offLoopbackRefusal(env, 'env', true)).toBeUndefined()
      expect(offLoopbackRefusal(env, 'default', false)).toBeUndefined()
    }
    expect(offLoopbackRefusal({ BASE_URL: 'crm.example.com' }, 'default', true)).toContain(
      'BASE_URL is set to an address sovrium dev cannot read'
    )
  })

  test('names the address without the user name or password it carries', () => {
    const refusal = offLoopbackRefusal(
      { BASE_URL: 'https://preview:Harbour-Gate-4410@crm.example.com:8443/app/' },
      'default',
      true
    )
    expect(refusal).toContain('BASE_URL=https://crm.example.com:8443/app/ says')
    expect(refusal).not.toContain('preview')
    expect(refusal).not.toContain('Harbour-Gate-4410')
    expect(offLoopbackRefusal({ BASE_URL: 'https://crm.example.com/' }, 'default', true)).toContain(
      'BASE_URL=https://crm.example.com says'
    )
  })

  test('a loopback or empty SOVRIUM_BASE_URL changes nothing', () => {
    for (const url of ['', 'http://localhost:3000', 'http://[::1]:5000'])
      expect(
        offLoopbackRefusal({ BASE_URL: '', SOVRIUM_BASE_URL: url }, 'default', true)
      ).toBeUndefined()
  })
})

describe('externalDatabaseRefusal', () => {
  const external = { DATABASE_URL: 'postgres://db.example/crm' }

  test('lets the disposable database through, flag or not', () => {
    expect(externalDatabaseRefusal({}, false, 'default', true)).toBeUndefined()
    expect(externalDatabaseRefusal({ DATABASE_URL: '' }, false, 'default', true)).toBeUndefined()
  })

  test('refuses a DATABASE_URL without --external-database, naming the flag', () => {
    const refusal = externalDatabaseRefusal(external, false, 'env', true) ?? ''
    expect(refusal).toContain('DATABASE_URL')
    expect(refusal).toContain('--external-database')
    expect(refusal).toContain('nothing was created')
  })

  test('refuses the default password on an external database, never printing it', () => {
    const refusal = externalDatabaseRefusal(external, true, 'default', true) ?? ''
    expect(refusal).toContain('SOVRIUM_DEV_PASSWORD')
    expect(refusal).not.toContain(DEV_ADMIN_PASSWORD)
  })

  test('asks no password of an app that declares no auth, but still wants the flag', () => {
    expect(externalDatabaseRefusal(external, true, 'default', false)).toBeUndefined()
    expect(externalDatabaseRefusal(external, false, 'default', false) ?? '').toContain(
      '--external-database'
    )
  })

  test('accepts the flag with a password of the developer own', () => {
    expect(externalDatabaseRefusal(external, true, 'env', true)).toBeUndefined()
  })
})

describe('devOpenUrl', () => {
  const url = 'http://localhost:3000'

  test('opens the sign-in page when the app declares auth and that page', () => {
    expect(devOpenUrl({ auth: {}, pages: [{ path: '/' }, { path: '/login' }] }, url)).toBe(
      'http://localhost:3000/login'
    )
  })

  test('opens the root when the sign-in page is not declared', () => {
    expect(devOpenUrl({ auth: {}, pages: [{ path: '/' }] }, url)).toBe(url)
  })

  test('opens the root when the app declares no auth', () => {
    expect(devOpenUrl({ pages: [{ path: '/login' }] }, url)).toBe(url)
  })
})

describe('the session file', () => {
  test('round-trips, readable by its owner only', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'sovrium-dev-session-'))
    try {
      const session = {
        appName: 'crm',
        email: 'admin@crm.local',
        password: DEV_ADMIN_PASSWORD,
        url: 'http://localhost:3000',
        signInUrl: 'http://localhost:3000/login',
        startedAt: '2026-10-24T09:00:00.000Z',
      }
      await writeDevSession(dir, session)
      expect(await readDevSession(dir)).toEqual(session)
      expect((await stat(devSessionPath(dir))).mode & 0o777).toBe(0o600)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  test('reads as undefined when there is none', async () => {
    expect(await readDevSession(join(tmpdir(), 'no-such-dev-dir-xyz'))).toBeUndefined()
  })
})
