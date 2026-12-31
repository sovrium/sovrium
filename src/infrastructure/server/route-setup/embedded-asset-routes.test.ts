/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Hono } from 'hono'
import {
  GEIST_MONO_FONT_FILE,
  GEIST_SANS_FONT_FILE,
  webFontHref,
} from '@/infrastructure/css/theme/fonts/web-font-files'
import { setupWebFontRoutes } from './embedded-asset-routes'

const app = setupWebFontRoutes(new Hono())

describe('setupWebFontRoutes', () => {
  test.each([GEIST_SANS_FONT_FILE, GEIST_MONO_FONT_FILE].map((font) => [webFontHref(font)]))(
    '%s answers woff2 bytes cached for a year, immutable',
    async (href) => {
      const response = await app.request(href)
      expect(response.status).toBe(200)
      expect(response.headers.get('content-type')).toBe('font/woff2')
      expect(response.headers.get('cache-control')).toBe('public, max-age=31536000, immutable')
      const bytes = new Uint8Array(await response.arrayBuffer())
      expect(new TextDecoder().decode(bytes.slice(0, 4))).toBe('wOF2')
      expect(response.headers.get('content-length')).toBe(String(bytes.byteLength))
    }
  )

  test('a stale hash still gets the face, never under the immutable header', async () => {
    const response = await app.request('/assets/fonts/geist-00000000.woff2')
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).not.toContain('immutable')
  })

  test('HEAD answers the length with no body', async () => {
    const response = await app.request(webFontHref(GEIST_SANS_FONT_FILE), { method: 'HEAD' })
    expect(response.status).toBe(200)
    expect(Number(response.headers.get('content-length'))).toBeGreaterThan(10_000)
  })

  test('an unknown or traversing name is a 404', async () => {
    expect((await app.request('/assets/fonts/inter-19f9c925.woff2')).status).toBe(404)
    expect((await app.request('/assets/fonts/x/../../.env')).status).toBe(404)
    expect((await app.request('/assets/fonts/')).status).toBe(404)
  })
})
