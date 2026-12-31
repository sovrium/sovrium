/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { betterAuth } from 'better-auth'
import { memoryAdapter } from 'better-auth/adapters/memory'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { ownMachineOrigin, walletServesWithoutBaseUrl } from './own-machine-origin'
import { buildWalletPlugin } from './wallet'
import type { Auth } from '@/domain/models/app/auth'

const VARIABLES = [
  'SOVRIUM_DEV_MODE',
  'NODE_ENV',
  'TRUSTED_PROXY_HOPS',
  'BASE_URL',
  'SOVRIUM_BIND_HOST',
  'HOSTNAME',
] as const
const saved = Object.fromEntries(VARIABLES.map((name) => [name, process.env[name]]))

/** A dev session on a developer's machine: dev mode on, nothing else set. */
beforeEach(() => {
  VARIABLES.forEach((name) => {
    delete process.env[name]
  })
  process.env['SOVRIUM_DEV_MODE'] = 'on'
})
afterEach(() => {
  VARIABLES.forEach((name) => {
    const value = saved[name]
    if (value === undefined) delete process.env[name]
    else process.env[name] = value
  })
})

const LOOPBACK = { bindHost: 'localhost', listenUnix: undefined }
const request = (host: string, extra: Readonly<Record<string, string>> = {}) =>
  new Headers({ host, ...extra })

describe('ownMachineOrigin', () => {
  test("serves a request made on this machine in a dev session on a developer's own server", () => {
    expect(ownMachineOrigin(request('localhost:3000'), LOOPBACK)).toBe('http://localhost:3000')
    expect(ownMachineOrigin(request('127.0.0.1'), LOOPBACK)).toBe('http://127.0.0.1')
    expect(ownMachineOrigin(request('[::1]:4321'), LOOPBACK)).toBe('http://[::1]:4321')
    expect(
      ownMachineOrigin(request('localhost:3000'), { bindHost: '127.0.0.2', listenUnix: undefined })
    ).toBe('http://localhost:3000')
  })

  test('without dev mode, nothing is served, NODE_ENV whatever it says', () => {
    delete process.env['SOVRIUM_DEV_MODE']
    process.env['NODE_ENV'] = 'development'
    expect(walletServesWithoutBaseUrl(LOOPBACK)).toBe(false)
    expect(ownMachineOrigin(request('localhost:3000'), LOOPBACK)).toBeUndefined()
  })

  test("a server that is not a developer's own serves nothing, dev mode on", () => {
    expect(
      ownMachineOrigin(request('localhost:3000'), { bindHost: '0.0.0.0', listenUnix: undefined })
    ).toBeUndefined()
    expect(
      ownMachineOrigin(request('localhost:3000'), {
        bindHost: 'localhost',
        listenUnix: '/run/app.sock',
      })
    ).toBeUndefined()
    expect(ownMachineOrigin(request('localhost:3000'), undefined)).toBeUndefined()
    process.env['TRUSTED_PROXY_HOPS'] = '1'
    expect(ownMachineOrigin(request('localhost:3000'), LOOPBACK)).toBeUndefined()
    delete process.env['TRUSTED_PROXY_HOPS']
    process.env['NODE_ENV'] = 'production'
    expect(ownMachineOrigin(request('localhost:3000'), LOOPBACK)).toBeUndefined()
  })

  test('a host that is not one of the three forms, or a forwarded request, is not served', () => {
    for (const host of ['collectors.atelier.example', '127.0.0.2:3000', 'localhost.example', '']) {
      expect(ownMachineOrigin(request(host), LOOPBACK), host).toBeUndefined()
    }
    for (const name of [
      'forwarded',
      'x-forwarded-for',
      'x-forwarded-host',
      'x-forwarded-proto',
      'x-real-ip',
    ]) {
      expect(
        ownMachineOrigin(request('localhost:3000', { [name]: 'x' }), LOOPBACK),
        name
      ).toBeUndefined()
    }
  })
})

describe('one listener per server', () => {
  const AUTH = { strategies: [{ type: 'wallet', chains: ['ethereum'] }] } as unknown as Auth
  const instanceFor = (listener: { readonly bindHost: string; readonly listenUnix: undefined }) =>
    betterAuth({
      secret: 'unit-test-secret-of-forty-characters-long!!',
      baseURL: 'http://localhost:3000',
      database: memoryAdapter({
        user: [],
        session: [],
        account: [],
        verification: [],
        walletAddress: [],
      }),
      advanced: { disableCSRFCheck: true },
      plugins: [...buildWalletPlugin(AUTH, undefined, listener)],
    })
  const askNonce = (instance: ReturnType<typeof instanceFor>) =>
    instance.handler(
      new Request('http://localhost:3000/api/auth/wallet/nonce', {
        method: 'POST',
        headers: { host: 'localhost:3000', 'content-type': 'application/json' },
        body: JSON.stringify({ chain: 'ethereum' }),
      })
    )

  test('two auth instances in one process each answer by the listener of their own server', async () => {
    const own = instanceFor({ bindHost: 'localhost', listenUnix: undefined })
    const everyAddress = instanceFor({ bindHost: '0.0.0.0', listenUnix: undefined })
    expect((await askNonce(own)).status).toBe(200)
    expect((await askNonce(everyAddress)).status).toBe(404)
    expect((await askNonce(own)).status).toBe(200)
  })
})
