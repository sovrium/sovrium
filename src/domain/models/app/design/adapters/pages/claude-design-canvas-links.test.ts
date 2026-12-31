/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  addressWithoutLanguage,
  boardLinkAttributes,
  isNetworkAddress,
  pageOfAddress,
  type CanvasLinkContext,
} from './claude-design-canvas-links'

const CONTEXT: CanvasLinkContext = {
  page: 'queue',
  routes: [
    { name: 'queue', path: '/queue' },
    { name: 'records', path: '/records/:table' },
    { name: 'new-record', path: '/records/new' },
    { name: 'home', path: '/' },
  ],
}

describe('boardLinkAttributes', () => {
  test('keeps a fragment as the link target', () => {
    expect(boardLinkAttributes('#views', CONTEXT)).toEqual([['href', '#views']])
  })

  test('names an in-app address and the page it draws, route parameters matched', () => {
    expect(boardLinkAttributes('/records/tickets?sort=title', CONTEXT)).toEqual([
      ['href', '#'],
      ['data-sovrium-href', '/records/tickets?sort=title'],
      ['data-sovrium-page', 'records'],
    ])
  })

  test('names a query on the same page as that page', () => {
    expect(boardLinkAttributes('?tab=closed', CONTEXT)).toEqual([
      ['href', '#'],
      ['data-sovrium-href', '?tab=closed'],
      ['data-sovrium-page', 'queue'],
    ])
  })

  test('names an in-app address no page draws by address only', () => {
    expect(boardLinkAttributes('/nowhere/at/all', CONTEXT)).toEqual([
      ['href', '#'],
      ['data-sovrium-href', '/nowhere/at/all'],
    ])
  })

  test('leaves no trace of a target outside the app', () => {
    for (const href of [
      'https://sovrium.com/en/docs',
      '//cdn.example.com/x',
      'mailto:desk@example.com',
      'javascript:alert(1)',
    ]) {
      expect(boardLinkAttributes(href, CONTEXT)).toEqual([['href', '#']])
    }
  })
})

describe('pageOfAddress', () => {
  test('prefers the most literal route', () => {
    expect(pageOfAddress(CONTEXT.routes, '/records/new')).toBe('new-record')
    expect(pageOfAddress(CONTEXT.routes, '/records/tickets')).toBe('records')
  })

  test('matches the site root', () => {
    expect(pageOfAddress(CONTEXT.routes, '/')).toBe('home')
  })

  test('answers nothing for an address no route matches', () => {
    expect(pageOfAddress(CONTEXT.routes, '/records')).toBeUndefined()
  })
})

describe('an address opening with a language segment', () => {
  const languages = ['en', 'fr']

  test('names the page its path without the segment draws', () => {
    expect(pageOfAddress(CONTEXT.routes, '/fr/records/tickets', languages)).toBe('records')
    expect(pageOfAddress(CONTEXT.routes, '/en', languages)).toBe('home')
    expect(
      boardLinkAttributes('/en/queue', { ...CONTEXT, languages }).find(
        ([name]) => name === 'data-sovrium-page'
      )
    ).toEqual(['data-sovrium-page', 'queue'])
  })

  test('is read as written when a route matches it, or when the code is not supported', () => {
    expect(pageOfAddress(CONTEXT.routes, '/records/fr', languages)).toBe('records')
    expect(pageOfAddress(CONTEXT.routes, '/de/queue', languages)).toBeUndefined()
  })

  test('splits into the address without it and its language', () => {
    expect(addressWithoutLanguage('/fr/about?tab=1', languages)).toEqual({
      address: '/about?tab=1',
      language: 'fr',
    })
    expect(addressWithoutLanguage('/fr', languages)).toEqual({ address: '/', language: 'fr' })
    expect(addressWithoutLanguage('/fr?x=1', languages)).toEqual({
      address: '/?x=1',
      language: 'fr',
    })
    expect(addressWithoutLanguage('/french', languages)).toEqual({ address: '/french' })
  })
})

describe('isNetworkAddress', () => {
  test('recognises absolute and protocol-relative addresses only', () => {
    expect(isNetworkAddress('https://example.com')).toBe(true)
    expect(isNetworkAddress(' //example.com')).toBe(true)
    expect(isNetworkAddress('/records')).toBe(false)
    expect(isNetworkAddress('images/x.png')).toBe(false)
  })
})
