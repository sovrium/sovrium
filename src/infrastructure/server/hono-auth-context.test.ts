/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { buildGetSession } from './hono-auth-context'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type { App } from '@/domain/models/app'
import type { DomainContext } from '@/infrastructure/server/domain-runtime'

/** An auth instance whose session lookup fails with `failure`. */
const failingAuth = (failure: unknown) =>
  ({
    api: { getSession: () => Promise.reject(failure) },
  }) as unknown as AuthInstance

type AuthInstance = Parameters<typeof buildGetSession>[0]['authInstance']

const readerOver = (authInstance: AuthInstance) => {
  const logged: { message: string; attributes: Readonly<Record<string, string>> }[] = []
  const resolved = new WeakMap<Headers, UserSession>()
  const read = buildGetSession({
    authInstance,
    app: { name: 'test-app' } as App,
    domainContext: {} as DomainContext,
    ended: new WeakSet<Headers>(),
    resolved,
    log: (message, attributes) => {
      logged.push({ message, attributes })
    },
  })
  return { read, logged, resolved }
}

const readerWith = (failure: unknown) => readerOver(failingAuth(failure))

describe('buildGetSession — a session read that fails', () => {
  test('answers no session and logs the failure', async () => {
    const { read, logged } = readerWith(new TypeError('lookup failed'))

    const session = await read(new Headers({ cookie: 'better-auth.session_token=abc.def' }))

    expect(session).toBeUndefined()
    expect(logged).toHaveLength(1)
    expect(logged[0]?.attributes).toEqual({ failure: 'TypeError' })
  })

  test('logs the failure by its kind, never its message', async () => {
    const { read, logged } = readerWith(new Error('query failed with params abc.def'))

    await read(new Headers({ cookie: 'better-auth.session_token=abc.def' }))

    expect(JSON.stringify(logged)).not.toContain('abc.def')
  })

  test('names a tagged failure by its tag', async () => {
    const { read, logged } = readerWith({ _tag: 'DatabaseError' })

    await read(new Headers())

    expect(logged[0]?.attributes).toEqual({ failure: 'DatabaseError' })
  })

  test('keeps no session for the reads of a page it answers as a visitor', async () => {
    // The session is found, then the lookup of what it may read fails.
    const found = {
      api: {
        getSession: () =>
          Promise.resolve({
            session: { id: 's1', userId: 'u1' },
            user: { id: 'u1', role: 'admin' },
          }),
      },
    } as unknown as AuthInstance
    const { read, logged, resolved } = readerOver(found)
    const headers = new Headers()

    const session = await read(headers)

    expect(session).toBeUndefined()
    expect(logged).toHaveLength(1)
    expect(resolved.get(headers)).toBeUndefined()
  })
})

describe('buildGetSession — an API key minted for other surfaces', () => {
  test('a key that works over MCP only opens no session on a page', async () => {
    const mcpOnly = {
      api: {
        getSession: () =>
          Promise.resolve({
            session: {
              id: 'k1',
              userId: 'u1',
              apiKeyScope: { access: 'full', surfaces: ['mcp'] },
            },
            user: { id: 'u1', role: 'admin' },
          }),
      },
    } as unknown as AuthInstance
    const { read, logged, resolved } = readerOver(mcpOnly)
    const headers = new Headers({ 'x-api-key': 'sk_mcp_only' })

    const session = await read(headers)

    expect(session).toBeUndefined()
    expect(logged).toHaveLength(0)
    expect(resolved.get(headers)).toBeUndefined()
  })
})
