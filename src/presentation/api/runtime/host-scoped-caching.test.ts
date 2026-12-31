/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterEach, describe, expect, test } from 'bun:test'
import { Hono } from 'hono'
import {
  hostScopedCacheControl,
  hostScopedDefaultCaching,
  privateInsteadOfPublic,
} from './host-scoped-caching'

describe('privateInsteadOfPublic', () => {
  test('replaces public and keeps the freshness', () => {
    expect(privateInsteadOfPublic('public, max-age=300')).toBe('private, max-age=300')
    expect(privateInsteadOfPublic('public, max-age=60, stale-while-revalidate=300')).toBe(
      'private, max-age=60, stale-while-revalidate=300'
    )
    expect(privateInsteadOfPublic('public, no-cache')).toBe('private, no-cache')
  })

  test('leaves a value with no public directive as it is', () => {
    expect(privateInsteadOfPublic('private, no-store')).toBe('private, no-store')
  })
})

const LOCAL = { answersOnlyLocalNames: true } as const
const ANY_HOST = { answersOnlyLocalNames: false } as const

/** The headers of an answer sent with `cacheControl`, already varying on `Accept-Encoding`. */
const answerUnder = async (
  server: { readonly answersOnlyLocalNames: boolean },
  cacheControl: string
) => {
  const app = new Hono().get('/', (c) => {
    c.header('Vary', 'Accept-Encoding', { append: true })
    return c.text('page', 200, { 'Cache-Control': hostScopedCacheControl(c, cacheControl, server) })
  })
  const response = await app.request('/')
  return {
    cacheControl: response.headers.get('Cache-Control'),
    vary: response.headers.get('Vary'),
  }
}

describe('hostScopedCacheControl', () => {
  const saved = process.env['BASE_URL']
  afterEach(() => {
    if (saved === undefined) delete process.env['BASE_URL']
    else process.env['BASE_URL'] = saved
  })

  test('a server answering only its own names keeps the answer as it was', async () => {
    delete process.env['BASE_URL']
    expect(await answerUnder(LOCAL, 'public, max-age=300')).toEqual({
      cacheControl: 'public, max-age=300',
      vary: 'Accept-Encoding',
    })
  })

  test('a declared BASE_URL keeps the answer as it was on a server answering any host', async () => {
    process.env['BASE_URL'] = 'https://app.example.com'
    expect(await answerUnder(ANY_HOST, 'public, max-age=300')).toEqual({
      cacheControl: 'public, max-age=300',
      vary: 'Accept-Encoding',
    })
  })

  test('with no BASE_URL on a server answering any host: private, Vary appended once', async () => {
    delete process.env['BASE_URL']
    expect(await answerUnder(ANY_HOST, 'public, no-cache')).toEqual({
      cacheControl: 'private, no-cache',
      vary: 'Accept-Encoding, Host, X-Forwarded-Host',
    })
  })

  test('an answer no shared cache keeps is left as it is, with no Vary added', async () => {
    delete process.env['BASE_URL']
    expect(await answerUnder(ANY_HOST, 'private, no-store')).toEqual({
      cacheControl: 'private, no-store',
      vary: 'Accept-Encoding',
    })
  })
})

/** The headers of an answer that declares no `Cache-Control` of its own. */
const undeclaredAnswerUnder = async (server: { readonly answersOnlyLocalNames: boolean }) => {
  const app = new Hono().get('/', (c) => {
    c.header('Vary', 'Accept-Encoding', { append: true })
    return c.text('form page', 200, hostScopedDefaultCaching(c, server))
  })
  const response = await app.request('/')
  return {
    cacheControl: response.headers.get('Cache-Control'),
    vary: response.headers.get('Vary'),
  }
}

describe('hostScopedDefaultCaching', () => {
  const saved = process.env['BASE_URL']
  afterEach(() => {
    if (saved === undefined) delete process.env['BASE_URL']
    else process.env['BASE_URL'] = saved
  })

  test('with no BASE_URL on a server answering any host: private, varying on the address', async () => {
    delete process.env['BASE_URL']
    expect(await undeclaredAnswerUnder(ANY_HOST)).toEqual({
      cacheControl: 'private',
      vary: 'Accept-Encoding, Host, X-Forwarded-Host',
    })
  })

  test('a server answering only its own names, or a declared BASE_URL, adds nothing', async () => {
    delete process.env['BASE_URL']
    expect(await undeclaredAnswerUnder(LOCAL)).toEqual({
      cacheControl: null,
      vary: 'Accept-Encoding',
    })
    process.env['BASE_URL'] = 'https://app.example.com'
    expect(await undeclaredAnswerUnder(ANY_HOST)).toEqual({
      cacheControl: null,
      vary: 'Accept-Encoding',
    })
  })
})
