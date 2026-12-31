/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterEach, describe, expect, test } from 'bun:test'
import { Hono } from 'hono'
import { hostNameOf, isMachineName, localHostNames } from './local-host-names'

const POSTURE_KEYS = [
  'BASE_URL',
  'HOSTNAME',
  'SOVRIUM_BIND_HOST',
  'TRUSTED_PROXY_HOPS',
  'SOVRIUM_LISTEN_UNIX',
] as const

/** The status a request addressed to another name gets, under `posture`. */
const statusForForeignName = async (posture: Readonly<Record<string, string>>) => {
  for (const key of POSTURE_KEYS) delete process.env[key]
  Object.assign(process.env, posture)
  const app = new Hono()
    .use(
      '*',
      localHostNames((c) => c.text('not found', 404))
    )
    .get('/', (c) => c.text('served'))
  const response = await app.request('/', { headers: { host: 'rebind.example.com' } })
  return response.status
}

describe('localHostNames arms in a strictly local posture only', () => {
  const saved = Object.fromEntries(POSTURE_KEYS.map((key) => [key, process.env[key]]))
  afterEach(() => {
    for (const key of POSTURE_KEYS) {
      const value = saved[key]
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  })

  const POSTURES: readonly (readonly [Readonly<Record<string, string>>, 404 | 200])[] = [
    [{}, 404],
    [{ SOVRIUM_BIND_HOST: '127.0.0.1' }, 404],
    [{ SOVRIUM_BIND_HOST: '0.0.0.0' }, 200],
    // `HOSTNAME` is never the bind address: alone, the server binds localhost.
    [{ HOSTNAME: '0.0.0.0' }, 404],
    [{ HOSTNAME: '127.0.0.1', SOVRIUM_BIND_HOST: '0.0.0.0' }, 200],
    [{ TRUSTED_PROXY_HOPS: '1' }, 200],
    [{ SOVRIUM_LISTEN_UNIX: '/run/sovrium.sock' }, 200],
    [{ BASE_URL: 'http://localhost:3000' }, 404],
    [{ BASE_URL: 'http://localhost:3000', SOVRIUM_LISTEN_UNIX: '/run/s.sock' }, 200],
    [{ BASE_URL: 'http://localhost:3000', TRUSTED_PROXY_HOPS: '1' }, 200],
    [{ BASE_URL: 'https://app.example.com' }, 200],
  ]
  for (const [posture, expected] of POSTURES) {
    test(`${JSON.stringify(posture)} answers another name ${expected}`, async () => {
      expect(await statusForForeignName(posture)).toBe(expected)
    })
  }
})

describe('hostNameOf', () => {
  test('drops the port and lowercases', () => {
    expect(hostNameOf('LocalHost:5207')).toBe('localhost')
  })

  test('unwraps an IPv6 literal', () => {
    expect(hostNameOf('[::1]:5207')).toBe('::1')
  })

  test('drops one trailing dot', () => {
    expect(hostNameOf('app.acme.localhost.:80')).toBe('app.acme.localhost')
  })
})

describe('isMachineName', () => {
  test('serves the loopback names and the .localhost zone', () => {
    for (const name of ['localhost', '127.0.0.1', '::1', 'app.acme.localhost']) {
      expect(isMachineName(name, [])).toBe(true)
    }
  })

  test('serves a declared name', () => {
    expect(isMachineName('build-box.lan', ['build-box.lan'])).toBe(true)
  })

  test('refuses any other name, and an empty one', () => {
    expect(isMachineName('rebind.attacker.example', ['localhost'])).toBe(false)
    expect(isMachineName('localhost.evil.example', [])).toBe(false)
    expect(isMachineName('', [])).toBe(false)
  })
})
