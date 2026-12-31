/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Hono } from 'hono'
import { declaresReadPassword, mountReadPasswordCacheHeaders } from './read-password-cache-headers'
import type { App } from '@/domain/models/app'

const table = (name: string, permissions: Record<string, unknown>) => ({
  id: 1,
  name,
  fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
  permissions,
})

const openSite = { name: 'site', tables: [table('regattas', { read: 'all' })] } as unknown as App
const clubSite = {
  name: 'club',
  tables: [table('members', { readPassword: '$env.MEMBERS_PASSWORD' })],
} as unknown as App

/** A server answering a page and a records read, with the same headers either way. */
const routes = (hono: Readonly<Hono>): Hono =>
  (hono as Hono)
    .get('/about', (c) =>
      c.html('<p>About</p>', 200, { 'Cache-Control': 'public, max-age=300', Vary: 'Accept' })
    )
    .get('/api/tables/:table/records', (c) =>
      c.json({ records: [] }, 200, { 'Cache-Control': 'private, no-cache' })
    )

const headersOf = async (hono: Hono, path: string) =>
  Object.fromEntries((await hono.request(path)).headers.entries())

describe('mountReadPasswordCacheHeaders', () => {
  test('mounts nothing on an app whose tables name no readPassword', () => {
    const hono = new Hono()
    expect(declaresReadPassword(openSite)).toBe(false)
    expect(mountReadPasswordCacheHeaders(hono, openSite)).toBe(hono)
  })

  test('leaves every header of such an app byte for byte as it was', async () => {
    const bare = routes(new Hono())
    const mounted = routes(mountReadPasswordCacheHeaders(new Hono(), openSite))
    for (const path of ['/about', '/api/tables/regattas/records']) {
      expect(await headersOf(mounted, path)).toEqual(await headersOf(bare, path))
    }
  })

  test('on an app declaring one, every page and the locked reads of its table vary with the cookie', async () => {
    const mounted = routes(mountReadPasswordCacheHeaders(new Hono(), clubSite))
    const page = await headersOf(mounted, '/about')
    expect(page['vary']).toMatch(/Cookie/)
    expect(page['cache-control']).toBe('public, max-age=300')
    const locked = await headersOf(mounted, '/api/tables/members/records')
    expect(locked['vary']).toMatch(/Cookie/)
    // Without the unlock the read is not one the password opened
    expect(locked['cache-control']).toBe('private, no-cache')
  })
})
