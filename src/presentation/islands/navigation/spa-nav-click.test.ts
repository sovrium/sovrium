/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { isAppPath, servedRequest } from './spa-nav-click'

/** What an app page's navigation serves, its default: every page of the app. */
const appPage = isAppPath

/** What the operator console's navigation serves: the pages of its mount. */
const consoleMount = (url: URL): boolean => url.pathname.startsWith('/_admin')

const saved = (globalThis as { location?: unknown }).location

beforeEach(() => {
  ;(globalThis as { location?: unknown }).location = {
    href: 'https://app.example/campaigns',
    origin: 'https://app.example',
    pathname: '/campaigns',
    search: '',
  }
})

afterEach(() => {
  ;(globalThis as { location?: unknown }).location = saved
})

describe('servedRequest', () => {
  test('serves a move to another page of the app, as an absolute address', () => {
    expect(servedRequest({ url: '/campaigns/2' }, appPage)).toEqual({
      url: 'https://app.example/campaigns/2',
    })
    expect(servedRequest({ url: '/campaigns?status=open#top' }, appPage)).toEqual({
      url: 'https://app.example/campaigns?status=open#top',
    })
  })

  test('serves this very page as the page drawn again in place', () => {
    expect(servedRequest({ url: '/campaigns' }, appPage)).toEqual({})
  })

  test('leaves a fragment of this very document to the browser', () => {
    expect(servedRequest({ url: '/campaigns#notes' }, appPage)).toBeUndefined()
  })

  test.each([
    '/api/tables/campaigns/records/export',
    '/assets/logo.avif',
    '/_admin/tables',
    '/l/promo',
    'https://elsewhere.example/campaigns',
    '//elsewhere.example/campaigns',
  ])('does not serve %p: the asker loads it itself', (url) => {
    expect(servedRequest({ url }, appPage)).toBeUndefined()
  })

  test('throws on an address that does not parse, so the event goes unclaimed', () => {
    expect(() => servedRequest({ url: 'https://[' }, appPage)).toThrow()
  })

  test('passes a refresh request through unchanged', () => {
    expect(servedRequest({ quiet: true }, appPage)).toEqual({ quiet: true })
    expect(servedRequest({}, appPage)).toEqual({})
  })

  test('a page whose path only starts like a short link is still a page', () => {
    expect(servedRequest({ url: '/launch' }, appPage)).toEqual({
      url: 'https://app.example/launch',
    })
  })

  test('serves only what its own scope admits', () => {
    expect(servedRequest({ url: '/_admin/tables' }, consoleMount)).toEqual({
      url: 'https://app.example/_admin/tables',
    })
    expect(servedRequest({ url: '/campaigns/2' }, consoleMount)).toBeUndefined()
  })
})
