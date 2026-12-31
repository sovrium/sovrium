/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  compareRoutePatterns,
  fillRoutePattern,
  findMatchingRoute,
  matchRoute,
} from './route-matcher'

describe('matchRoute', () => {
  test('matches static route exactly', () => {
    const result = matchRoute('/about', '/about')
    expect(result.matched).toBe(true)
    expect(result.params).toEqual({})
  })

  test('does not match different static route', () => {
    const result = matchRoute('/about', '/contact')
    expect(result.matched).toBe(false)
    expect(result.params).toEqual({})
  })

  test('matches root path', () => {
    const result = matchRoute('/', '/')
    expect(result.matched).toBe(true)
    expect(result.params).toEqual({})
  })

  test('matches dynamic route with single parameter', () => {
    const result = matchRoute('/blog/:slug', '/blog/hello-world')
    expect(result.matched).toBe(true)
    expect(result.params).toEqual({ slug: 'hello-world' })
  })

  test('percent-decodes a captured parameter', () => {
    expect(matchRoute('/users/:email', '/users/enduser%40example.com').params).toEqual({
      email: 'enduser@example.com',
    })
  })

  test('keeps a parameter that is not valid percent-encoding as it arrived', () => {
    expect(matchRoute('/files/:name', '/files/100%').params).toEqual({ name: '100%' })
  })

  test('matches dynamic route with numeric parameter', () => {
    const result = matchRoute('/products/:id', '/products/123')
    expect(result.matched).toBe(true)
    expect(result.params).toEqual({ id: '123' })
  })

  test('matches dynamic route with multiple parameters', () => {
    const result = matchRoute('/users/:userId/posts/:postId', '/users/123/posts/456')
    expect(result.matched).toBe(true)
    expect(result.params).toEqual({ userId: '123', postId: '456' })
  })

  test('does not match dynamic route with wrong prefix', () => {
    const result = matchRoute('/blog/:slug', '/products/hello-world')
    expect(result.matched).toBe(false)
    expect(result.params).toEqual({})
  })

  test('does not match dynamic route with missing segment', () => {
    const result = matchRoute('/blog/:slug', '/blog')
    expect(result.matched).toBe(false)
    expect(result.params).toEqual({})
  })

  test('does not match dynamic route with extra segment', () => {
    const result = matchRoute('/blog/:slug', '/blog/hello-world/extra')
    expect(result.matched).toBe(false)
    expect(result.params).toEqual({})
  })

  test('matches dynamic parameter with hyphens', () => {
    const result = matchRoute('/blog/:slug', '/blog/hello-world-test')
    expect(result.matched).toBe(true)
    expect(result.params).toEqual({ slug: 'hello-world-test' })
  })

  test('matches nested static path with dynamic parameter', () => {
    const result = matchRoute('/api/v1/users/:id', '/api/v1/users/123')
    expect(result.matched).toBe(true)
    expect(result.params).toEqual({ id: '123' })
  })
})

describe('findMatchingRoute', () => {
  test('finds matching static route', () => {
    const patterns = ['/about', '/contact', '/pricing']
    const result = findMatchingRoute(patterns, '/contact')
    expect(result).toEqual({ index: 1, params: {} })
  })

  test('finds matching dynamic route', () => {
    const patterns = ['/about', '/blog/:slug', '/products/:id']
    const result = findMatchingRoute(patterns, '/blog/hello-world')
    expect(result).toEqual({ index: 1, params: { slug: 'hello-world' } })
  })

  test('returns first match when multiple patterns could match', () => {
    const patterns = ['/blog/:slug', '/blog/featured']
    const result = findMatchingRoute(patterns, '/blog/featured')
    // First pattern matches (dynamic route)
    expect(result).toEqual({ index: 0, params: { slug: 'featured' } })
  })

  test('returns undefined when no route matches', () => {
    const patterns = ['/about', '/blog/:slug', '/products/:id']
    const result = findMatchingRoute(patterns, '/not-found')
    expect(result).toBeUndefined()
  })

  test('handles empty patterns array', () => {
    const result = findMatchingRoute([], '/about')
    expect(result).toBeUndefined()
  })

  test('finds route with multiple parameters', () => {
    const patterns = ['/about', '/users/:userId/posts/:postId']
    const result = findMatchingRoute(patterns, '/users/123/posts/456')
    expect(result).toEqual({ index: 1, params: { userId: '123', postId: '456' } })
  })
})

const ordered = (...patterns: readonly string[]) => patterns.toSorted(compareRoutePatterns)

describe('compareRoutePatterns', () => {
  test('puts a written-out segment before a parameter, and a parameter before a catch-all', () => {
    expect(ordered('/people/*', '/people/:rest*', '/people/:id', '/people/to-review')).toEqual([
      '/people/to-review',
      '/people/:id',
      '/people/*',
      '/people/:rest*',
    ])
  })

  test('compares from the left, the first difference deciding', () => {
    expect(ordered('/people/:id/history', '/people/to-review/:step')).toEqual([
      '/people/to-review/:step',
      '/people/:id/history',
    ])
    expect(ordered('/docs/:path*', '/docs/:area/:page')).toEqual([
      '/docs/:area/:page',
      '/docs/:path*',
    ])
  })

  test('orders patterns of several lengths the same whatever order they come in', () => {
    const table = ['/people/help/:topic*', '/people/:id', '/people/team', '/people/help/contact']
    const wanted = ['/people/team', '/people/help/contact', '/people/help/:topic*', '/people/:id']
    expect(ordered(...table)).toEqual(wanted)
    expect(ordered(...table.toReversed())).toEqual(wanted)
  })

  test('leaves two patterns of the same shape in the order given', () => {
    expect(ordered('/people/:slug', '/people/:id')).toEqual(['/people/:slug', '/people/:id'])
  })
})

describe('matchRoute (wildcard)', () => {
  test('matches a trailing wildcard with one segment', () => {
    const result = matchRoute('/portal/*', '/portal/projects')
    expect(result.matched).toBe(true)
    expect(result.params).toEqual({})
  })

  test('matches a trailing wildcard with multiple segments', () => {
    const result = matchRoute('/portal/*', '/portal/projects/p1')
    expect(result.matched).toBe(true)
  })

  test('matches a trailing wildcard with zero remaining segments', () => {
    const result = matchRoute('/portal/*', '/portal/')
    expect(result.matched).toBe(true)
  })

  test('does not match a different prefix', () => {
    const result = matchRoute('/portal/*', '/admin/projects')
    expect(result.matched).toBe(false)
  })

  // Documents intentional behaviour: `/portal/*` is "/portal/" + anything,
  // so the bare prefix without trailing slash does not match. Same shape
  // as Express / Hono naive globs. Apps that want both `/portal` and
  // `/portal/...` should declare two pages or normalize via redirect.
  test('does NOT match the bare prefix without a trailing slash', () => {
    const result = matchRoute('/portal/*', '/portal')
    expect(result.matched).toBe(false)
  })

  // Adjacent prefix tokens (`/portalx`) must not match `/portal/*`.
  test('does not match a path that shares the prefix without a slash', () => {
    const result = matchRoute('/portal/*', '/portalx')
    expect(result.matched).toBe(false)
  })

  // Non-trailing `*` is treated as a literal character — by design, only
  // a single trailing `*` segment activates the wildcard.
  test('treats non-trailing * as literal (no glob in middle of path)', () => {
    const literalMatch = matchRoute('/portal/*/x', '/portal/*/x')
    expect(literalMatch.matched).toBe(true)
    const noGlob = matchRoute('/portal/*/x', '/portal/anything/x')
    expect(noGlob.matched).toBe(false)
  })
})

describe('fillRoutePattern', () => {
  test('fills each named segment with its parameter', () => {
    expect(fillRoutePattern('/orders/:id', { id: '42' })).toBe('/orders/42')
    expect(fillRoutePattern('/users/:userId/posts/:postId', { userId: '7', postId: '9' })).toBe(
      '/users/7/posts/9'
    )
  })

  test('fills a trailing named wildcard with the remainder it captured', () => {
    expect(fillRoutePattern('/docs/:path*', { path: 'guides/setup' })).toBe('/docs/guides/setup')
  })

  test('leaves a static path, an unnamed wildcard and a missing parameter as written', () => {
    expect(fillRoutePattern('/about', {})).toBe('/about')
    expect(fillRoutePattern('/portal/*', {})).toBe('/portal/*')
    expect(fillRoutePattern('/orders/:id', {})).toBe('/orders/:id')
  })

  test('is the inverse of matchRoute', () => {
    const pattern = '/shops/:shop/orders/:id'
    const { params } = matchRoute(pattern, '/shops/north/orders/42')
    expect(fillRoutePattern(pattern, params)).toBe('/shops/north/orders/42')
  })
})
