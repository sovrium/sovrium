/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Hono } from 'hono'
import { setupDefaultFaviconRoute } from './default-favicon-route'
import type { App } from '@/domain/models/app'

const appWith = (meta: Record<string, unknown>): App =>
  ({ name: 'icons', pages: [{ name: 'home', path: '/', meta }] }) as unknown as App

describe('setupDefaultFaviconRoute', () => {
  test('an app with no favicon is answered a cached ICO', async () => {
    const response = await setupDefaultFaviconRoute(new Hono(), appWith({})).request('/favicon.ico')
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('image/x-icon')
    expect(response.headers.get('cache-control')).toMatch(/max-age=\d+/)
    const bytes = new Uint8Array(await response.arrayBuffer())
    // ICO header: reserved 0, type 1 (icon), one image
    expect([...bytes.slice(0, 6)]).toEqual([0, 0, 1, 0, 1, 0])
  })

  test('an app that declares a favicon, in either form, gets no default', async () => {
    for (const meta of [{ favicon: './icon.svg' }, { favicons: { icon: './icon.svg' } }]) {
      const response = await setupDefaultFaviconRoute(new Hono(), appWith(meta)).request(
        '/favicon.ico'
      )
      expect(response.status).toBe(404)
    }
  })
})
