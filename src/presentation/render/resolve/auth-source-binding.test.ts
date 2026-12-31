/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { bindAuthSourcesInTree } from './auth-source-binding'
import type { App } from '@/domain/models/app'

const app = { name: 'atelier', auth: { strategies: [{ type: 'emailAndPassword' }] } } as App
const member = { userId: 'u1', role: 'member' }

/** A settings group: a section holding a grid of the reader's own list. */
const group = (list: string): Record<string, unknown> => ({
  type: 'section',
  children: [{ type: 'container', children: [{ type: 'table', dataSource: { auth: list } }] }],
})

const gridOf = (tree: readonly unknown[]): unknown =>
  (
    (tree[0] as { children: { children: unknown[] }[] }).children[0] as {
      children: unknown[]
    }
  ).children[0]

describe('bindAuthSourcesInTree', () => {
  test('binds a nested account list to its scoped endpoint', () => {
    const tree = bindAuthSourcesInTree([group('sessions')], app, member)
    expect((gridOf(tree) as { dataSource: unknown }).dataSource).toEqual({
      system: { endpoint: '/api/account/lists/sessions', rowsKey: 'rows' },
    })
  })

  test('drops a nested admin-only list for a member', () => {
    const tree = bindAuthSourcesInTree([group('members')], app, member)
    const container = (tree[0] as { children: { children: unknown[] }[] }).children[0]
    expect(container?.children).toEqual([])
  })

  test('draws an admin-only list for an administrator, with her passkey where the app requires one', () => {
    const admin = { userId: 'u2', role: 'admin' }
    const guarded = { ...app, auth: { ...app.auth, passkeys: { requireForAdmin: true } } } as App
    const drawn = (host: App, session: typeof admin & { signInMethod?: string }) =>
      gridOf(bindAuthSourcesInTree([group('members')], host, session)) !== undefined
    expect(drawn(app, admin)).toBe(true)
    expect(drawn(guarded, admin)).toBe(false)
    expect(drawn(guarded, { ...admin, signInMethod: 'passkey' })).toBe(true)
  })

  test('returns a tree with nothing to bind by reference', () => {
    const components = [{ type: 'section', children: [{ type: 'text', content: 'Hi' }] }]
    expect(bindAuthSourcesInTree(components, app, member)).toBe(components)
  })
})
