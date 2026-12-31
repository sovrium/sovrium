/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  asPageOwnRead,
  isSpeculativeLoad,
  isTopLevelDocumentNavigation,
} from './page-navigation-read'

const headersOf =
  (named: Readonly<Record<string, string>>) =>
  (name: string): string | undefined =>
    named[name]

describe('isTopLevelDocumentNavigation', () => {
  test('a link followed from another site is a top-level navigation', () => {
    const header = headersOf({
      'sec-fetch-site': 'cross-site',
      'sec-fetch-mode': 'navigate',
      'sec-fetch-dest': 'document',
      'sec-fetch-user': '?1',
    })
    expect(isTopLevelDocumentNavigation('GET', header)).toBe(true)
    expect(isTopLevelDocumentNavigation('HEAD', header)).toBe(true)
  })

  test("another site's script fetch is not one", () => {
    const header = headersOf({
      origin: 'https://elsewhere.example',
      'sec-fetch-site': 'cross-site',
      'sec-fetch-mode': 'cors',
      'sec-fetch-dest': 'empty',
    })
    expect(isTopLevelDocumentNavigation('GET', header)).toBe(false)
  })

  test('a frame another site embeds is not one, though it navigates', () => {
    const header = headersOf({
      'sec-fetch-site': 'cross-site',
      'sec-fetch-mode': 'navigate',
      'sec-fetch-dest': 'iframe',
    })
    expect(isTopLevelDocumentNavigation('GET', header)).toBe(false)
  })

  test('a request naming neither header is not one', () => {
    expect(isTopLevelDocumentNavigation('GET', headersOf({}))).toBe(false)
  })

  test('half of the pair, or a mixed pair, is not one', () => {
    expect(isTopLevelDocumentNavigation('GET', headersOf({ 'sec-fetch-mode': 'navigate' }))).toBe(
      false
    )
    expect(isTopLevelDocumentNavigation('GET', headersOf({ 'sec-fetch-dest': 'document' }))).toBe(
      false
    )
    const corsDocument = headersOf({ 'sec-fetch-mode': 'cors', 'sec-fetch-dest': 'document' })
    expect(isTopLevelDocumentNavigation('GET', corsDocument)).toBe(false)
    const upperCase = headersOf({ 'sec-fetch-mode': 'NAVIGATE', 'sec-fetch-dest': 'Document' })
    expect(isTopLevelDocumentNavigation('GET', upperCase)).toBe(false)
  })

  test('a form post another site sends is not one, though the browser marks it a navigation', () => {
    const header = headersOf({
      'sec-fetch-site': 'cross-site',
      'sec-fetch-mode': 'navigate',
      'sec-fetch-dest': 'document',
    })
    expect(isTopLevelDocumentNavigation('POST', header)).toBe(false)
    expect(isTopLevelDocumentNavigation('DELETE', header)).toBe(false)
  })
})

const CROSS_SITE_NAVIGATION = {
  'sec-fetch-site': 'cross-site',
  'sec-fetch-mode': 'navigate',
  'sec-fetch-dest': 'document',
}

describe('a load the browser makes ahead of a click', () => {
  const speculative: ReadonlyArray<Readonly<Record<string, string>>> = [
    { 'sec-purpose': 'prefetch' },
    { 'sec-purpose': 'prefetch;prerender' },
    { 'sec-purpose': 'prerender' },
    { 'sec-purpose': 'prefetch;anonymous-client-ip' },
    { 'sec-purpose': 'prefetch; prerender' },
    { 'sec-purpose': 'PREFETCH' },
    { 'sec-purpose': 'Prefetch;Prerender' },
    { purpose: 'prefetch' },
    { purpose: 'Prefetch' },
  ]

  test.each(speculative.map((mark) => [JSON.stringify(mark), mark] as const))(
    'is not a top-level navigation: %s',
    (_label, mark) => {
      const header = headersOf({ ...CROSS_SITE_NAVIGATION, ...mark })
      expect(isSpeculativeLoad(header)).toBe(true)
      expect(isTopLevelDocumentNavigation('GET', header)).toBe(false)
    }
  )

  test('a purpose naming neither mark, or none at all, leaves the navigation alone', () => {
    const marks: ReadonlyArray<Readonly<Record<string, string>>> = [
      {},
      { 'sec-purpose': '' },
      { 'sec-purpose': 'other' },
      { purpose: 'prerender' },
    ]
    for (const mark of marks) {
      const header = headersOf({ ...CROSS_SITE_NAVIGATION, ...mark })
      expect(isSpeculativeLoad(header)).toBe(false)
      expect(isTopLevelDocumentNavigation('GET', header)).toBe(true)
    }
  })

  test('a word that only contains a mark is not one', () => {
    expect(isSpeculativeLoad(headersOf({ 'sec-purpose': 'noprefetch' }))).toBe(false)
    expect(isSpeculativeLoad(headersOf({ purpose: 'prefetching' }))).toBe(false)
  })
})

describe('asPageOwnRead', () => {
  test("replaces the navigation's origin marks by a same-origin read", () => {
    const own = asPageOwnRead(
      new Headers({
        origin: 'https://elsewhere.example',
        'sec-fetch-site': 'cross-site',
        'sec-fetch-mode': 'navigate',
        'sec-fetch-dest': 'document',
        'sec-fetch-user': '?1',
      })
    )
    expect(own.get('sec-fetch-site')).toBe('same-origin')
    expect(own.get('origin')).toBeNull()
    expect(own.get('sec-fetch-mode')).toBeNull()
    expect(own.get('sec-fetch-dest')).toBeNull()
    expect(own.get('sec-fetch-user')).toBeNull()
  })

  test("keeps the reader's credential and language, and leaves the headers it was given alone", () => {
    const sent = new Headers({
      cookie: 'session=abc',
      'accept-language': 'en-GB',
      'sec-fetch-site': 'cross-site',
    })
    const own = asPageOwnRead(sent)
    expect(own.get('cookie')).toBe('session=abc')
    expect(own.get('accept-language')).toBe('en-GB')
    expect(sent.get('sec-fetch-site')).toBe('cross-site')
  })
})
