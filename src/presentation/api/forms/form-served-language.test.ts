/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Hono } from 'hono'
import { servedFormLanguage } from './form-served-language'
import type { App } from '@/domain/models/app'

const app = {
  name: 'atelier',
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-US', label: 'English' },
      { code: 'fr', locale: 'fr-FR', label: 'Français' },
    ],
    translations: {
      en: { frozen: 'A sent invoice is frozen.' },
      fr: { frozen: 'Une facture envoyée est figée.' },
    },
  },
} as unknown as App

/**
 * The language a form asked at `address` is served in, and the `Vary` it
 * declares; `saved` is the language the account `userId` is signed in to chose.
 */
const servedAt = async (
  address: string,
  request: {
    readonly headers?: Record<string, string>
    readonly userId?: string
    readonly saved?: string
    readonly served?: App
  } = {}
) => {
  const { headers = {}, userId, saved, served = app } = request
  const chosen = saved === undefined ? {} : { storedLanguage: saved }
  const server = new Hono().get('/forms/contact', (c) => {
    if (userId !== undefined) c.set('session' as never, { userId, ...chosen } as never)
    return c.text(servedFormLanguage(c, served) ?? 'none')
  })
  const response = await server.request(address, { headers })
  return { language: await response.text(), vary: response.headers.get('vary') }
}

describe('servedFormLanguage', () => {
  test('a reader who chose nothing reads the default, whatever her browser speaks', async () => {
    const french = { headers: { 'accept-language': 'fr-FR,fr' } }
    expect(await servedAt('/forms/contact', french)).toEqual({ language: 'none', vary: 'Cookie' })
  })

  test('the language this browser remembers is served, and declared to a cache', async () => {
    const chosen = { headers: { cookie: 'sovrium_language=fr' } }
    expect(await servedAt('/forms/contact', chosen)).toEqual({ language: 'fr', vary: 'Cookie' })
  })

  test('the account outranks the browser', async () => {
    const reader = { headers: { cookie: 'sovrium_language=en' }, userId: 'u1', saved: 'fr' }
    expect((await servedAt('/forms/contact', reader)).language).toBe('fr')
    expect((await servedAt('/forms/contact', { ...reader, saved: undefined })).language).toBe('en')
  })

  test('a language in the address decides alone, and varies on nothing', async () => {
    const chosen = { headers: { cookie: 'sovrium_language=fr' }, userId: 'u1', saved: 'fr' }
    expect(await servedAt('/forms/contact?lang=en', chosen)).toEqual({ language: 'en', vary: null })
  })

  test('a language the app does not declare, or an app declaring none, decides nothing', async () => {
    const spanish = { headers: { cookie: 'sovrium_language=es' } }
    expect((await servedAt('/forms/contact', spanish)).language).toBe('none')
    const { languages: _none, ...single } = app
    const french = { headers: { cookie: 'sovrium_language=fr' }, served: single as App }
    expect(await servedAt('/forms/contact', french)).toEqual({ language: 'none', vary: null })
  })
})
