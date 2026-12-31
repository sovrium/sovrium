/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  acceptingConsole,
  acceptsConsoleHere,
  adapterAcceptingConsole,
  registrationScopeWithoutConsole,
} from './oauth-console-scope'

const IDENTITY = ['openid', 'profile', 'email', 'offline_access']

/** A stored row carrying the identity scopes. */
const row = (model: string) => ({ model, clientId: 'desk', scopes: [...IDENTITY] })

/** The fake adapter's shape. */
interface FakeAdapter {
  readonly findOne: (input: { model: string }) => Promise<unknown>
  readonly findMany: (input: { model: string }) => Promise<ReadonlyArray<unknown>>
  readonly create: (input: { model: string }) => Promise<unknown>
  readonly count: () => Promise<number>
  readonly transaction: <R>(callback: (trx: FakeAdapter) => Promise<R>) => Promise<R>
}

/** A fake adapter whose client and token rows carry the identity scopes. */
const fakeAdapter = (): FakeAdapter => {
  const adapter: FakeAdapter = {
    findOne: async ({ model }: { model: string }) => row(model),
    findMany: async ({ model }: { model: string }) => [row(model)],
    create: async ({ model }: { model: string }) => row(model),
    count: async () => 3,
    transaction: async (callback) => callback(adapter),
  }
  return adapter
}

describe('acceptingConsole', () => {
  test('adds console to a stored scope list that lacks it', () => {
    expect(acceptingConsole({ clientId: 'desk', scopes: ['openid'] })).toEqual({
      clientId: 'desk',
      scopes: ['openid', 'console'],
    })
  })

  test('leaves a row already accepting console, a row with no list, and no row alone', () => {
    const row = { scopes: ['openid', 'console'] }
    expect(acceptingConsole(row)).toBe(row)
    expect(acceptingConsole({ scopes: undefined })).toEqual({ scopes: undefined })
    expect(acceptingConsole(null)).toBeNull()
  })
})

describe('adapterAcceptingConsole', () => {
  test('reads client rows as accepting console and every other model as stored', async () => {
    const adapter = adapterAcceptingConsole(fakeAdapter())
    const client = (await adapter.findOne({ model: 'oauthClient' })) as { scopes: string[] }
    const token = (await adapter.findOne({ model: 'oauthRefreshToken' })) as { scopes: string[] }
    expect(client.scopes).toContain('console')
    expect(token.scopes).not.toContain('console')
    const many = (await adapter.findMany({ model: 'oauthClient' })) as Array<{ scopes: string[] }>
    expect(many[0]?.scopes).toContain('console')
    const created = (await adapter.create({ model: 'oauthClient' })) as { scopes: string[] }
    expect(created.scopes).toContain('console')
    expect(await adapter.count()).toBe(3)
  })

  test('wraps the adapter a transaction hands its callback', async () => {
    const adapter = adapterAcceptingConsole(fakeAdapter())
    const scopes = await adapter.transaction(async (trx) => {
      const row = (await trx.findOne({ model: 'oauthClient' })) as { scopes: string[] }
      return row.scopes
    })
    expect(scopes).toContain('console')
  })

  test('never writes console into the wrapped adapter', async () => {
    const original = fakeAdapter()
    await adapterAcceptingConsole(original).findOne({ model: 'oauthClient' })
    const stored = (await original.findOne({ model: 'oauthClient' })) as { scopes: string[] }
    expect(stored.scopes).not.toContain('console')
  })
})

describe('acceptsConsoleHere', () => {
  test('at authorisation only when the request names console', () => {
    expect(
      acceptsConsoleHere({ path: '/oauth2/authorize', query: { scope: 'openid console' } })
    ).toBe(true)
    expect(acceptsConsoleHere({ path: '/oauth2/authorize', query: { scope: 'openid' } })).toBe(
      false
    )
    expect(acceptsConsoleHere({ path: '/oauth2/authorize', query: {} })).toBe(false)
  })

  test('always at the consent, continue and token endpoints, never elsewhere', () => {
    expect(acceptsConsoleHere({ path: '/oauth2/consent' })).toBe(true)
    expect(acceptsConsoleHere({ path: '/oauth2/continue' })).toBe(true)
    expect(acceptsConsoleHere({ path: '/oauth2/token' })).toBe(true)
    expect(acceptsConsoleHere({ path: '/oauth2/userinfo' })).toBe(false)
  })
})

describe('registrationScopeWithoutConsole', () => {
  test('drops console and keeps the rest', () => {
    expect(registrationScopeWithoutConsole('openid console email')).toBe('openid email')
  })

  test('falls back to the identity scopes when console was all it named', () => {
    expect(registrationScopeWithoutConsole('console')).toBe(IDENTITY.join(' '))
  })
})
