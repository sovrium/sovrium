/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Hono } from 'hono'
import { pageReaderLanguage, pageReadMarks, pageWriteLanguage } from './page-write-language'
import type { App } from '@/domain/models/app'
import type { Context } from 'hono'

const bilingual = {
  name: 'journal',
  languages: {
    default: 'fr',
    supported: [
      { code: 'fr', locale: 'fr-FR', label: 'Français' },
      { code: 'en', locale: 'en-US', label: 'English' },
    ],
  },
} as unknown as App

/** The language a POST to `/write{query}` carrying `headers` fills. */
const languageOf = async (
  app: App,
  query: string,
  headers: Record<string, string>
): Promise<string> => {
  const server = new Hono().post('/write', (c) => c.text(pageWriteLanguage(c, app) ?? 'none'))
  const response = await server.request(`/write${query}`, { method: 'POST', headers })
  return response.text()
}

describe('pageWriteLanguage', () => {
  test('a page under /en/ writes English', async () => {
    expect(await languageOf(bilingual, '', { referer: 'http://x.test/en/articles/1' })).toBe('en')
  })

  test('the unprefixed page writes the browser language it was served in when the app detects it', async () => {
    const headers = { referer: 'http://x.test/articles/1', 'accept-language': 'en-US' }
    expect(await languageOf(bilingual, '', headers)).toBe('en')
  })

  test('without detection, the unprefixed page writes the default language', async () => {
    const app = { ...bilingual, languages: { ...bilingual.languages!, detectBrowser: false } }
    const headers = { referer: 'http://x.test/articles/1', 'accept-language': 'en-US' }
    expect(await languageOf(app as App, '', headers)).toBe('fr')
  })

  test('the address outranks the remembered choice, which outranks the browser', async () => {
    const remembered = { cookie: 'sovrium_language=en', 'accept-language': 'fr-FR' }
    expect(await languageOf(bilingual, '', { ...remembered, referer: 'http://x.test/a' })).toBe(
      'en'
    )
    expect(await languageOf(bilingual, '', { ...remembered, referer: 'http://x.test/fr/a' })).toBe(
      'fr'
    )
  })

  test("the page's own meta.lang outranks the browser", async () => {
    const pinned = {
      ...bilingual,
      pages: [{ name: 'about', path: '/about/:id', meta: { lang: 'en-US' } }],
    } as unknown as App
    const headers = { referer: 'http://x.test/about/7', 'accept-language': 'fr-FR' }
    expect(await languageOf(pinned, '', headers)).toBe('en')
  })

  test('an explicit ?lang= wins over the page address', async () => {
    expect(await languageOf(bilingual, '?lang=en', { referer: 'http://x.test/fr/a' })).toBe('en')
  })

  test('a first segment that is no declared language, or no Referer, writes the default', async () => {
    expect(await languageOf(bilingual, '', { referer: 'http://x.test/de/a' })).toBe('fr')
    expect(await languageOf(bilingual, '', { referer: 'not a url' })).toBe('fr')
    expect(await languageOf(bilingual, '', {})).toBe('fr')
  })

  test('?lang=* writes the default language', async () => {
    expect(await languageOf(bilingual, '?lang=*', {})).toBe('fr')
  })

  test('an app declaring no languages has no write language', async () => {
    const app = { name: 'plain' } as unknown as App
    expect(await languageOf(app, '', { referer: 'http://x.test/en/a' })).toBe('none')
  })
})

/** The language the reader of a GET sent from `referer`, or by the page at `page`, reads. */
const readerOf = async (address: string, referer: string, page?: string): Promise<string> => {
  const server = new Hono().get('/read', (c) => c.text(pageReaderLanguage(c, bilingual) ?? '-'))
  const env = page === undefined ? {} : pageReadMarks({ req: { path: page } } as unknown as Context)
  return (await server.request(address, { headers: { referer } }, env)).text()
}

/** The two languages of a request from a page at a bare address: a rule's words, and a write's. */
const signedIn = async (storedLanguage: string, headers: Record<string, string>, from = '/a') => {
  const server = new Hono().get('/read', (c) => {
    c.set('session' as never, { userId: 'u1', storedLanguage } as never)
    return c.json([pageReaderLanguage(c, bilingual), pageWriteLanguage(c, bilingual)])
  })
  const sent = { ...headers, referer: `http://x.test${from}` }
  return (await server.request('/read', { headers: sent })).json()
}

describe('pageReaderLanguage — the language her account chose', () => {
  test('is the one she is told in, with no cookie, whatever her browser says', async () => {
    expect(await signedIn('fr', { 'accept-language': 'en-US' })).toEqual(['fr', 'en'])
  })

  test('comes before the one this browser remembers', async () => {
    expect(await signedIn('en', { cookie: 'sovrium_language=fr' })).toEqual(['en', 'fr'])
  })

  test('comes after the address of the page', async () => {
    expect(await signedIn('en', {}, '/fr/a')).toEqual(['fr', 'fr'])
  })
})

describe('pageReaderLanguage', () => {
  test('a read of every language is said in the page’s, as any other read is', async () => {
    expect(await readerOf('/read?lang=*', 'http://x.test/en/a')).toBe('en')
    expect(await readerOf('/read', 'http://x.test/en/a')).toBe('en')
    expect(await readerOf('/read?lang=en', 'http://x.test/fr/a')).toBe('en')
  })

  test('a page’s own read is the page’s, not the one the reader came from', async () => {
    expect(await readerOf('/read', 'http://x.test/fr/a', '/en/b')).toBe('en')
  })
})
