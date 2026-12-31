/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Hono } from 'hono'
import { busyPageSpeakerFor } from '@/domain/models/app/languages/busy-page-words-service'
import { makeServerState } from '../server-state'
import { requestAdmissionMiddleware } from './request-admission'
import type { Languages } from '@/domain/models/app/languages'

/**
 * The door's half of the busy page's language: the admission line hands the
 * speaker the same request facts the idle guard does (the address, the cookie,
 * `Accept-Language`), so a page refused at the door and one cut past the guard
 * speak by one rule. The rule itself is `busy-page-words-service.test.ts`'s.
 */

const LANGUAGES = {
  default: 'en',
  supported: [
    { code: 'en', locale: 'en-GB', label: 'English', direction: 'ltr' },
    { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
  ],
} as unknown as Languages

const GERMAN_FIRST = {
  default: 'de',
  supported: [
    { code: 'de', locale: 'de-DE', label: 'Deutsch', direction: 'ltr' },
    { code: 'en', locale: 'en-GB', label: 'English', direction: 'ltr' },
  ],
} as unknown as Languages

/** An app serving one request at a time and queueing none, whose `/api/held` waits for `release`. */
const fullApp = (languages: Languages) => {
  const gate: { release: () => void } = { release: () => undefined }
  const held = new Promise<void>((resolve) => {
    gate.release = resolve
  })
  const app = new Hono()
    .use(
      '*',
      requestAdmissionMiddleware(
        makeServerState(),
        { SOVRIUM_MAX_ACTIVE_REQUESTS: '1', SOVRIUM_MAX_QUEUED_REQUESTS: '0' },
        [],
        { speaker: busyPageSpeakerFor(languages) }
      )
    )
    .get('/api/held', async (c) => {
      await held
      return c.json({ ok: true })
    })
    .get('*', (c) => c.html('<p>a page</p>'))
  return { app, release: () => gate.release() }
}

/** The busy page the door answers `path` with, while another request holds the only place. */
const refusedAt = async (languages: Languages, path: string, headers: Record<string, string>) => {
  const { app, release } = fullApp(languages)
  const holding = app.request('/api/held')
  const refused = await app.request(path, { headers: { Accept: 'text/html', ...headers } })
  release()
  await holding
  expect(refused.status).toBe(503)
  return refused.text()
}

const ENGLISH_BROWSER = { 'Accept-Language': 'en-GB,en;q=0.9' }

describe('the busy page at the door', () => {
  test('speaks the language of the address before the browser’s', async () => {
    const html = await refusedAt(LANGUAGES, '/fr/orders', ENGLISH_BROWSER)
    expect(html).toContain('<html lang="fr">')
    expect(html).toContain('<title>Application occupée</title>')
  })

  test('speaks the language the reader chose before the browser’s', async () => {
    const html = await refusedAt(LANGUAGES, '/orders', {
      ...ENGLISH_BROWSER,
      Cookie: 'sovrium_language=fr',
    })
    expect(html).toContain('<html lang="fr">')
  })

  test('ignores a remembered choice the app does not declare', async () => {
    const html = await refusedAt(LANGUAGES, '/orders', {
      ...ENGLISH_BROWSER,
      Cookie: 'sovrium_language=<script>',
    })
    expect(html).toContain('<html lang="en">')
    expect(html).not.toContain('<script>')
  })

  test('says English words under lang="en" in a language it has no words for', async () => {
    const html = await refusedAt(GERMAN_FIRST, '/orders', { 'Accept-Language': 'de-DE' })
    expect(html).toContain('<html lang="en">')
    expect(html).toContain('This app is busy right now.')
  })

  test('answers the same page for two addresses of one language', async () => {
    const pricing = await refusedAt(LANGUAGES, '/fr/pricing', ENGLISH_BROWSER)
    const missing = await refusedAt(LANGUAGES, '/fr/no-such-page', ENGLISH_BROWSER)
    // A first refusal carries no form, so nothing of the address is written into it.
    expect(missing).toBe(pricing)
  })
})
