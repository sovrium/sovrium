/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Hono } from 'hono'
import {
  PREVIEW_COOKIE_NAME,
  addressWithoutToken,
  isExemptHealthProbe,
  isLoopbackPeer,
  previewCookieValue,
  previewGate,
} from './preview-gate'

const TOKEN = 'pv-unit-0123456789abcdef0123456789abcdef'

const gatedApp = (): Hono =>
  new Hono()
    .use('*', previewGate({ token: TOKEN, notFound: (c) => c.text('Not Found', 404) }))
    .get('/', (c) => c.html('<html><head><title>x</title></head><body>home</body></html>'))
    .get('/api/health', (c) => c.json({ status: 'ok', app: { name: 'secret-app' } }))

describe('isLoopbackPeer', () => {
  test('accepts the IPv4 loopback range, ::1 and a mapped IPv4 loopback', () => {
    expect(isLoopbackPeer('127.0.0.1')).toBe(true)
    expect(isLoopbackPeer('127.4.5.6')).toBe(true)
    expect(isLoopbackPeer('::1')).toBe(true)
    expect(isLoopbackPeer('::ffff:127.0.0.1')).toBe(true)
  })

  test('refuses every other address, and an unknown one', () => {
    expect(isLoopbackPeer('203.0.113.7')).toBe(false)
    expect(isLoopbackPeer('10.0.0.1')).toBe(false)
    expect(isLoopbackPeer('::ffff:203.0.113.7')).toBe(false)
    expect(isLoopbackPeer('fe80::1')).toBe(false)
    expect(isLoopbackPeer(undefined)).toBe(false)
  })
})

const probe = (headers: Record<string, string> = {}, method = 'GET', path = '/api/health') => ({
  method,
  path,
  headers: new Headers(headers),
})

describe('isExemptHealthProbe', () => {
  test('exempts a direct GET /api/health from loopback', () => {
    expect(isExemptHealthProbe(probe(), '127.0.0.1')).toBe(true)
  })

  test('gates a probe from any other address', () => {
    expect(isExemptHealthProbe(probe(), '203.0.113.7')).toBe(false)
    expect(isExemptHealthProbe(probe(), undefined)).toBe(false)
  })

  test('gates a loopback probe that a proxy relayed', () => {
    for (const header of ['Forwarded', 'X-Forwarded-For', 'X-Real-IP']) {
      expect(isExemptHealthProbe(probe({ [header]: '203.0.113.7' }), '127.0.0.1')).toBe(false)
    }
  })

  test('gates another method or path', () => {
    expect(isExemptHealthProbe(probe({}, 'POST'), '127.0.0.1')).toBe(false)
    expect(isExemptHealthProbe(probe({}, 'GET', '/api/tables'), '127.0.0.1')).toBe(false)
  })
})

describe('previewCookieValue', () => {
  test('is derived from the token, never the token, and changes with it', () => {
    const value = previewCookieValue(TOKEN)
    expect(value).not.toContain(TOKEN)
    expect(value).toBe(previewCookieValue(TOKEN))
    expect(previewCookieValue(`${TOKEN}x`)).not.toBe(value)
  })
})

describe('addressWithoutToken', () => {
  test('keeps the path and other parameters and removes preview', () => {
    expect(addressWithoutToken(`http://h/about?preview=${TOKEN}&lang=fr`)).toBe('/about?lang=fr')
    expect(addressWithoutToken(`http://h/?preview=${TOKEN}`)).toBe('/')
  })

  test('never answers a protocol-relative target that would leave the site', () => {
    expect(addressWithoutToken(`http://h//other.example/x?preview=${TOKEN}`)).toBe('/')
    expect(addressWithoutToken(`http://h/\\other.example?preview=${TOKEN}`)).toBe('/')
  })
})

describe('previewGate', () => {
  test('answers 404 without a cookie, and to a wrong token, setting nothing', async () => {
    const app = gatedApp()
    const bare = await app.request('/')
    expect(bare.status).toBe(404)
    const wrong = await app.request('/?preview=nope')
    expect(wrong.status).toBe(404)
    expect(wrong.headers.get('Set-Cookie')).toBeNull()
  })

  test('admits a valid token with a redirect and a derived cookie, which then opens the page', async () => {
    const app = gatedApp()
    const admitted = await app.request(`/?preview=${TOKEN}&lang=fr`)
    expect(admitted.status).toBe(302)
    expect(admitted.headers.get('Location')).toBe('/?lang=fr')
    const cookie = admitted.headers.get('Set-Cookie') ?? ''
    expect(cookie).toContain(`${PREVIEW_COOKIE_NAME}=${previewCookieValue(TOKEN)}`)
    expect(cookie).not.toContain(TOKEN)
    const home = await app.request('/', {
      headers: { Cookie: `${PREVIEW_COOKIE_NAME}=${previewCookieValue(TOKEN)}` },
    })
    expect(home.status).toBe(200)
    expect(home.headers.get('X-Robots-Tag')).toBe('noindex')
    expect(await home.text()).toContain('<meta name="robots" content="noindex">')
  })

  test('refuses a cookie minted for another token', async () => {
    const home = await gatedApp().request('/', {
      headers: { Cookie: `${PREVIEW_COOKIE_NAME}=${previewCookieValue(`${TOKEN}-old`)}` },
    })
    expect(home.status).toBe(404)
  })

  test('gates the health check when no socket peer is known', async () => {
    expect((await gatedApp().request('/api/health')).status).toBe(404)
  })

  test('answers robots.txt with the whole site disallowed once admitted', async () => {
    const robots = await gatedApp().request('/robots.txt', {
      headers: { Cookie: `${PREVIEW_COOKIE_NAME}=${previewCookieValue(TOKEN)}` },
    })
    expect(await robots.text()).toBe('User-agent: *\nDisallow: /\n')
  })
})
