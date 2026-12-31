/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { resolveAuthOrigin } from '@/infrastructure/auth/better-auth/mcp-resource-identity'
import { loopbackRequestOrigin } from '@/infrastructure/auth/better-auth/plugins/loopback-origin'
import { publishBoundOrigin, resolveServerOrigin } from './server-origin-live'

const ENV_KEYS = ['BASE_URL', 'PORT'] as const

// `process.env` is written directly below: it is the subject under test, and
// there is no way to exercise an env-reading resolver without setting the env.
// Each case restores what it saved so the suite stays order-independent.

describe('resolveServerOrigin', () => {
  const saved = new Map<string, string | undefined>()

  beforeEach(() => {
    ENV_KEYS.forEach((key) => saved.set(key, process.env[key]))
    ENV_KEYS.forEach((key) => delete process.env[key])
  })

  afterEach(() => {
    ENV_KEYS.forEach((key) => {
      const value = saved.get(key)
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    })
    // Leave the module's published origin in a known state for whatever runs
    // next in this process — the value is module-scoped by design.
    publishBoundOrigin('http://localhost:3000')
  })

  test('prefers BASE_URL over the bound origin', () => {
    // Behind a proxy the operator is the only party who knows the public
    // address: the process sees its own socket and nothing about the name in
    // front of it.
    publishBoundOrigin('http://localhost:57857')
    process.env['BASE_URL'] = 'https://links.example.com'
    expect(resolveServerOrigin()).toBe('https://links.example.com')
  })

  test('strips a trailing slash from BASE_URL so a path concatenates cleanly', () => {
    process.env['BASE_URL'] = 'https://links.example.com/'
    expect(resolveServerOrigin()).toBe('https://links.example.com')
  })

  test('strips repeated trailing slashes', () => {
    process.env['BASE_URL'] = 'https://links.example.com///'
    expect(resolveServerOrigin()).toBe('https://links.example.com')
  })

  test('falls back to the origin the server actually bound', () => {
    publishBoundOrigin('http://localhost:57857')
    expect(resolveServerOrigin()).toBe('http://localhost:57857')
  })

  test('prefers the bound origin over PORT — this is the whole point', () => {
    // `PORT` is a REQUEST, not a result. The E2E harness spawns with `PORT=0`
    // and the bind retries on EADDRINUSE, so a PORT-derived origin yields
    // `http://localhost:0` — an address that passes every well-formedness
    // check anyone would write and opens nowhere.
    process.env['PORT'] = '0'
    publishBoundOrigin('http://localhost:57857')
    expect(resolveServerOrigin()).toBe('http://localhost:57857')
  })

  test('re-publishing replaces the previous boot origin', () => {
    // `--watch` and the E2E harness both restart the server inside one
    // process; a stale origin would send a later link to a dead port.
    publishBoundOrigin('http://localhost:1111')
    publishBoundOrigin('http://localhost:2222')
    expect(resolveServerOrigin()).toBe('http://localhost:2222')
  })

  test('normalises the published origin too', () => {
    publishBoundOrigin('http://localhost:4711/')
    expect(resolveServerOrigin()).toBe('http://localhost:4711')
  })
})

/**
 * Every reader of `BASE_URL` answers through one rule (`declaredBaseUrl`,
 * `preBindOrigin`). Each row is what all four readers answer. Their one
 * difference is by design — without `BASE_URL`, the server's origin is the
 * socket it bound while Better Auth (and the MCP audience it mints) keeps the
 * pre-bind address, because every auth instance is built before the bind.
 */
describe('one BASE_URL rule across its readers', () => {
  const saved = new Map<string, string | undefined>()
  const loopback = new Headers({ host: 'localhost:57857' })

  beforeEach(() => {
    ENV_KEYS.forEach((key) => saved.set(key, process.env[key]))
    ENV_KEYS.forEach((key) => delete process.env[key])
    publishBoundOrigin('http://localhost:57857')
  })

  afterEach(() => {
    ENV_KEYS.forEach((key) => {
      const value = saved.get(key)
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    })
    publishBoundOrigin('http://localhost:3000')
  })

  const rows: ReadonlyArray<{
    readonly env: Readonly<Record<string, string>>
    readonly auth: string
    readonly server: string
    readonly loopback: string | undefined
  }> = [
    {
      env: {},
      auth: 'http://localhost:3000',
      server: 'http://localhost:57857',
      loopback: 'http://localhost:57857',
    },
    {
      env: { PORT: '8080' },
      auth: 'http://localhost:8080',
      server: 'http://localhost:57857',
      loopback: 'http://localhost:57857',
    },
    {
      env: { BASE_URL: '', PORT: '8080' },
      auth: 'http://localhost:8080',
      server: 'http://localhost:57857',
      loopback: 'http://localhost:57857',
    },
    {
      env: { BASE_URL: 'https://app.example.com/', PORT: '8080' },
      auth: 'https://app.example.com',
      server: 'https://app.example.com',
      loopback: undefined,
    },
  ]

  rows.forEach((row) => {
    test(`agrees for ${JSON.stringify(row.env)}`, () => {
      Object.entries(row.env).forEach(([key, value]) => {
        process.env[key] = value
      })
      expect(resolveAuthOrigin()).toBe(row.auth)
      expect(resolveServerOrigin()).toBe(row.server)
      expect(loopbackRequestOrigin(loopback)).toBe(row.loopback)
    })
  })
})
