/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Hono } from 'hono'
import { keepRegionsAnswersPrivate } from './page-regions-answer'

/** Page routes as the server answers them: found, refused, past a ceiling, moved, missing. */
const pages = () =>
  keepRegionsAnswersPrivate(new Hono())
    .get('/desk', (c) => c.html('<main>desk</main>', 200, { 'Cache-Control': 'public, no-cache' }))
    .get('/refused', (c) => c.text('Bad Request', 400))
    .get('/busy', (c) => c.json({ code: 'RATE_LIMITED' }, 429, { 'Retry-After': '30' }))
    .get('/moved', (c) => c.redirect('/desk', 302))
    .notFound((c) => c.html('<main>not here</main>', 404))

const ASK = { 'X-Sovrium-Partial': 'regions', 'X-Sovrium-Tables': 'projects' }
const ADDRESSES = ['/desk', '/refused', '/busy', '/moved', '/nowhere'] as const

describe('what a regions request is answered', () => {
  test.each(ADDRESSES)('%s is its sender’s alone, whatever its status', async (address) => {
    const answer = await pages().request(address, { headers: ASK })
    expect(answer.headers.get('Cache-Control')).toBe('private, no-store')
  })

  test('each keeps the status and the body of the page’s own answer', async () => {
    const statuses = await Promise.all(
      ADDRESSES.map(async (address) => (await pages().request(address, { headers: ASK })).status)
    )
    expect(statuses).toEqual([200, 400, 429, 302, 404])
    const busy = await pages().request('/busy', { headers: ASK })
    expect(busy.headers.get('Retry-After')).toBe('30')
  })
})

describe('what any other request is answered', () => {
  test('keeps the headers its page gave it', async () => {
    const hono = pages()
    expect((await hono.request('/desk')).headers.get('Cache-Control')).toBe('public, no-cache')
    for (const address of ['/refused', '/busy', '/nowhere']) {
      expect((await hono.request(address)).headers.get('Cache-Control')).toBeNull()
    }
  })

  test('an address naming the ask is any other request', async () => {
    const answer = await pages().request('/desk?_partial=regions&_tables=projects')
    expect(answer.headers.get('Cache-Control')).toBe('public, no-cache')
    const content = await pages().request('/desk', { headers: { 'X-Sovrium-Partial': 'content' } })
    expect(content.headers.get('Cache-Control')).toBe('public, no-cache')
  })
})
