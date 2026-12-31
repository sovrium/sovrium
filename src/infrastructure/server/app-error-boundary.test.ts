/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Hono } from 'hono'
import { createTaggedError } from '@/domain/errors/create-tagged-error'
import { attachErrorBoundary, thrownValueOf } from '@/infrastructure/server/app-error-boundary'
import type { App } from '@/domain/models/app'

const ProbeFailure = createTaggedError('ProbeFailure')

/** What `onError` receives, and what the boundary unwraps it to, for a handler that throws `value`. */
const caughtFor = async (value: unknown) => {
  const seen: { received?: Error } = {}
  const probe = new Hono()
    .get('/', () => {
      throw value
    })
    .onError((error) => {
      seen.received = error
      return new Response(null, { status: 500 })
    })
  await probe.request('/')
  if (seen.received === undefined) throw new Error('onError never ran')
  return { received: seen.received, thrown: thrownValueOf(seen.received) }
}

describe('thrownValueOf', () => {
  test('a thrown tagged failure that is not an Error is unwrapped from Hono’s wrapper', async () => {
    const failure = new ProbeFailure('boom')
    const { received, thrown } = await caughtFor(failure)
    expect(received).toBeInstanceOf(Error)
    expect(thrown).toBe(failure)
  })

  test('a thrown Error reaches the classifiers as itself', async () => {
    const failure = new TypeError('broken')
    const { received, thrown } = await caughtFor(failure)
    expect(received).toBe(failure)
    expect(thrown).toBe(failure)
  })

  test('a thrown string keeps its wrapper, whose message is the string', async () => {
    const { received, thrown } = await caughtFor('plain words')
    expect(thrown).toBe(received)
    expect(received.message).toBe('plain words')
  })

  test('an Error our code raised with a message and an object cause is never unwrapped', () => {
    const named = new Error('read failed', { cause: { _tag: 'Inner' } })
    expect(thrownValueOf(named)).toBe(named)
  })
})

/** The server's error boundary around one API route that throws `value`. */
const boundaryApp = (value: unknown) =>
  attachErrorBoundary(
    new Hono().get('/api/probe', () => {
      throw value
    }),
    {
      app: { name: 'probe' } as unknown as App,
      renderNotFoundPage: async () => '<p>not found</p>',
      renderErrorPage: async () => '<p>error</p>',
      notFoundBody: (message) => ({ success: false, message: message ?? 'Not found' }),
    }
  )

describe('attachErrorBoundary — the language of a last-resort page', () => {
  const app = {
    name: 'shop',
    languages: {
      default: 'en',
      supported: [
        { code: 'en', locale: 'en-US', label: 'English' },
        { code: 'fr', locale: 'fr-FR', label: 'Français' },
      ],
    },
  } as unknown as App
  const answered = (path: string, headers: Readonly<Record<string, string>>) =>
    attachErrorBoundary(
      new Hono().get('/:lang/broken', () => {
        throw new Error('render failed')
      }),
      {
        app,
        renderNotFoundPage: async (_app, language) => `missing in ${language}`,
        renderErrorPage: async (_app, language) => `error in ${language}`,
        notFoundBody: (message) => ({ success: false, message: message ?? 'Not found' }),
      }
    ).request(path, { headers })

  test('the address decides before the browser, on both pages', async () => {
    const english = { 'Accept-Language': 'en-US' }
    expect(await (await answered('/fr/broken', english)).text()).toBe('error in fr')
    expect(await (await answered('/fr/nowhere', english)).text()).toBe('missing in fr')
  })

  test('a bare address takes the remembered choice, and says what it was chosen from', async () => {
    const chosen = { 'Accept-Language': 'en-US', Cookie: 'sovrium_language=fr' }
    expect(await (await answered('/shop/broken', chosen)).text()).toBe('error in fr-FR')
    const missing = await answered('/nowhere', chosen)
    expect(await missing.text()).toBe('missing in fr-FR')
    expect(missing.headers.get('Vary')).toBe('Cookie, Accept-Language')
  })
})

describe('attachErrorBoundary', () => {
  test('a thrown tagged failure on an API path is answered 500 with the fixed sentence', async () => {
    const response = await boundaryApp(new ProbeFailure('secret detail')).request('/api/probe')
    expect(response.status).toBe(500)
    const body = (await response.json()) as { readonly message: string }
    expect(body.message).toBe('Internal server error')
  })

  test('a thrown string on an API path never reaches the caller', async () => {
    const response = await boundaryApp('connection string here').request('/api/probe')
    expect(response.status).toBe(500)
    expect(await response.text()).not.toContain('connection string')
  })
})
