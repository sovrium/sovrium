/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  busyPageSpeakerFor,
  busyPageWordsFor,
} from '@/domain/models/app/languages/busy-page-words-service'
import {
  busyPageFor,
  busyPageHtml,
  busyPageSpeakerOf,
  declareBusyPageSpeaker,
  refusedAddressOf,
} from './busy-page'
import { idleCutResponse } from './request-idle-cut'
import type { Languages } from '@/domain/models/app/languages'

const BILINGUAL = {
  default: 'en',
  supported: [
    { code: 'en', locale: 'en-GB', label: 'English', direction: 'ltr' },
    { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
  ],
} as unknown as Languages

const ORDERS = new URL('http://localhost/orders')

describe('the busy page in the reader’s language', () => {
  test('is English, as it always was, when no words are given', () => {
    const html = busyPageHtml(ORDERS, 5, false)
    expect(html).toContain('<html lang="en">')
    expect(html).toContain('<h1>This app is busy right now.</h1>')
    expect(html).toContain('It will try again in 5 seconds.')
  })

  test('speaks French to a French reader, its lang set to match', () => {
    const html = busyPageHtml(
      ORDERS,
      5,
      true,
      busyPageWordsFor(BILINGUAL, { path: '/orders', acceptLanguage: 'fr-FR,fr;q=0.9' })
    )
    expect(html).toContain('<html lang="fr">')
    expect(html).toContain('Cette application est occupée pour le moment.')
    expect(html).toContain('<button type="submit">Réessayer</button>')
    expect(html).not.toContain('This app is busy right now.')
  })

  test("escapes an author's own words", () => {
    const renamed = {
      ...BILINGUAL,
      translations: { en: { 'sovrium.busyPage.heading': '<img src=x onerror=alert(1)>' } },
    } as unknown as Languages
    const html = busyPageHtml(
      ORDERS,
      5,
      false,
      busyPageWordsFor(renamed, { path: '/orders', acceptLanguage: 'en' })
    )
    expect(html).not.toContain('<img')
    expect(html).toContain('&#60;img')
  })

  test('varies on Accept-Language and Cookie, so no cache hands one reader another’s language', () => {
    expect(busyPageFor(ORDERS, undefined, 5).headers['Vary']).toBe('Accept-Language, Cookie')
  })

  test('the idle guard answers a page load in the words its app declared', async () => {
    const app = declareBusyPageSpeaker({}, busyPageSpeakerFor(BILINGUAL))
    expect(busyPageSpeakerOf(app)).toBeDefined()
    expect(busyPageSpeakerOf({})).toBeUndefined()
    const request = new Request('http://localhost/orders', {
      headers: { Accept: 'text/html', 'Accept-Language': 'fr-FR,fr;q=0.9' },
    })
    const answer = idleCutResponse(2, request, busyPageSpeakerOf(app))
    expect(answer.status).toBe(503)
    expect(await answer.text()).toContain('<html lang="fr">')
  })

  test('the idle guard reads the address and the remembered choice before the browser', async () => {
    const speaker = busyPageSpeakerFor(BILINGUAL)
    const english = { Accept: 'text/html', 'Accept-Language': 'en-GB,en;q=0.9' }
    const byAddress = idleCutResponse(
      2,
      new Request('http://localhost/fr/orders', { headers: english }),
      speaker
    )
    expect(await byAddress.text()).toContain('<html lang="fr">')
    const byChoice = idleCutResponse(
      2,
      new Request('http://localhost/orders', {
        headers: { ...english, Cookie: 'theme=dark; sovrium_language=fr' },
      }),
      speaker
    )
    expect(await byChoice.text()).toContain('<html lang="fr">')
  })
})

/**
 * Bun hands a request sent with no `Host` (HTTP/1.0) a relative URL, and one
 * whose `Host` is no valid authority an address `new URL` refuses: the guard
 * keeps that request as it arrived. Its refusal runs on a timer, where a throw
 * ends the process, so it never throws.
 */
const arrivedAs = (url: string, headers: Readonly<Record<string, string>>): Request =>
  ({ method: 'GET', url, headers: new Headers(headers) }) as unknown as Request

describe('a refused request whose address Bun could not make absolute', () => {
  test('is read for its path and query alone, whatever its authority', () => {
    expect(refusedAddressOf('/fr/orders?page=2').pathname).toBe('/fr/orders')
    expect(refusedAddressOf('http://x:99999/fr/orders?page=2').pathname).toBe('/fr/orders')
    expect(refusedAddressOf('http://x:99999/fr/orders?page=2').search).toBe('?page=2')
    expect(refusedAddressOf('http://[::1/fr').pathname).toBe('/fr')
    expect(refusedAddressOf('').pathname).toBe('/')
    expect(refusedAddressOf('http://localhost/orders').href).toBe('http://localhost/orders')
  })

  test('the idle guard answers its page load busy, in the language of its address', async () => {
    const speaker = busyPageSpeakerFor(BILINGUAL)
    const headers = { Accept: 'text/html' }
    for (const url of ['/fr/orders', 'http://x:99999/fr/orders', 'http://[::1/fr/orders']) {
      const answer = idleCutResponse(2, arrivedAs(url, headers), speaker)
      expect(answer.status).toBe(503)
      expect(await answer.text()).toContain('<html lang="fr">')
    }
  })
})
