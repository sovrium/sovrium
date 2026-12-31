/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  findDuplicateFeedPath,
  publishesFeed,
  resolveFeedPath,
} from './feed-path-uniqueness-validation'

describe('resolveFeedPath', () => {
  test('a page naming no path publishes at /feed.xml', () => {
    expect(resolveFeedPath({ rss: true })).toBe('/feed.xml')
    expect(resolveFeedPath({ rss: { limit: 5 } })).toBe('/feed.xml')
  })

  test('a page naming a path publishes there', () => {
    expect(resolveFeedPath({ rss: { path: '/journal/feed.xml' } })).toBe('/journal/feed.xml')
  })
})

describe('publishesFeed', () => {
  test('only a page whose rss is neither absent nor false publishes', () => {
    expect(publishesFeed({})).toBe(false)
    expect(publishesFeed({ rss: false })).toBe(false)
    expect(publishesFeed({ rss: true })).toBe(true)
    expect(publishesFeed({ rss: { path: '/a.xml' } })).toBe(true)
  })
})

describe('findDuplicateFeedPath', () => {
  test('refuses two pages naming the same address, at the second page', () => {
    expect(
      findDuplicateFeedPath([
        { name: 'home' },
        { name: 'journal', rss: { path: '/journal/feed.xml' } },
        { name: 'notebook', rss: { path: '/journal/feed.xml' } },
      ])
    ).toEqual({
      index: 2,
      message: 'Pages "journal" and "notebook" both publish a feed at /journal/feed.xml',
    })
  })

  test('refuses a page naming /feed.xml after a page publishing there by default', () => {
    expect(
      findDuplicateFeedPath([
        { name: 'changelog', rss: true },
        { name: 'journal', rss: { path: '/feed.xml' } },
      ])?.message
    ).toBe('Pages "changelog" and "journal" both publish a feed at /feed.xml')
  })

  test('refuses a defaulting page after a page naming /feed.xml', () => {
    expect(
      findDuplicateFeedPath([
        { name: 'journal', rss: { path: '/feed.xml' } },
        { name: 'changelog', rss: true },
      ])?.index
    ).toBe(1)
  })

  test('passes two pages that both default to /feed.xml', () => {
    expect(
      findDuplicateFeedPath([
        { name: 'changelog', rss: true },
        { name: 'journal', rss: { limit: 10 } },
      ])
    ).toBeUndefined()
  })

  test('passes feeds at addresses of their own, and pages publishing none', () => {
    expect(
      findDuplicateFeedPath([
        { name: 'changelog', rss: true },
        { name: 'journal', rss: { path: '/journal/feed.xml' } },
        { name: 'draft', rss: false },
        { name: 'about' },
      ])
    ).toBeUndefined()
  })
})
