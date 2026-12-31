/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Route parameters extracted from a dynamic path
 *
 * @example
 * ```typescript
 * const params = { slug: 'hello-world', id: '123' }
 * ```
 */
import { escapeRegExp } from '../sanitize/escape-regexp'
import { decodeSegment } from '../url/parse-url'

export type RouteParams = Readonly<Record<string, string>>

/**
 * Result of matching a URL against a route pattern
 */
export type RouteMatch = {
  readonly matched: boolean
  readonly params: RouteParams
}

/**
 * Converts a route pattern with dynamic segments into a regular expression
 *
 * Dynamic segments are defined with a colon prefix (e.g., :id, :slug)
 *
 * @param pattern - Route pattern (e.g., '/blog/:slug', '/products/:id')
 * @returns Regular expression to match URLs and capture parameters
 *
 * @example
 * ```typescript
 * const regex = patternToRegex('/blog/:slug')
 * // Returns: /^\/blog\/([^/]+)$/
 *
 * const regex2 = patternToRegex('/users/:userId/posts/:postId')
 * // Returns: /^\/users\/([^/]+)\/posts\/([^/]+)$/
 * ```
 */
function patternToRegex(pattern: string): Readonly<RegExp> {
  // Escape forward slashes and convert :param to capture groups.
  // A trailing `*` segment matches any remaining path (including nested
  // segments), enabling wildcard mounts like `/portal/*`.
  //
  // A trailing `:name*` segment is a named wildcard that captures the
  // remainder of the path (including any `/` separators) into a parameter
  // named `name`. This is what `/docs/:path*` uses so that
  // `/docs/guides/setup` matches with `params.path = 'guides/setup'`.
  const regexPattern = pattern
    .split('/')
    .map((segment, index, segments) => {
      const isLast = index === segments.length - 1
      if (segment.startsWith(':') && segment.endsWith('*') && isLast) {
        // Trailing named wildcard - capture any characters including `/`.
        // The `(.+)` (not `.*`) keeps the segment non-empty: `/docs/`
        // (with nothing after the slash) still won't match `:path*`.
        return '(.+)'
      }
      if (segment.startsWith(':')) {
        // Dynamic segment - capture any characters except forward slash
        return '([^/]+)'
      }
      if (segment === '*' && isLast) {
        // Trailing wildcard - match the rest of the path (zero or more segments)
        return '.*'
      }
      // Static segment - matched literally
      return escapeRegExp(segment)
    })
    .join('/')

  return new RegExp(`^${regexPattern}$`)
}

/**
 * Extracts parameter names from a route pattern
 *
 * @param pattern - Route pattern (e.g., '/blog/:slug')
 * @returns Array of parameter names (e.g., ['slug'])
 *
 * @example
 * ```typescript
 * const params = extractParamNames('/blog/:slug')
 * // Returns: ['slug']
 *
 * const params2 = extractParamNames('/users/:userId/posts/:postId')
 * // Returns: ['userId', 'postId']
 * ```
 */
export function extractParamNames(pattern: string): readonly string[] {
  return pattern
    .split('/')
    .filter((segment) => segment.startsWith(':'))
    .map((segment) => {
      // Strip leading `:` and (if present) trailing `*` for named wildcards.
      const body = segment.slice(1)
      return body.endsWith('*') ? body.slice(0, -1) : body
    })
}

/**
 * The concrete address a route pattern names for these parameters — the
 * inverse of {@link matchRoute}: each `:name` (or trailing `:name*`) segment
 * takes its parameter's value, as `matchRoute` captured it. A segment whose
 * parameter is absent, and an unnamed `*`, are left as written.
 *
 * @example
 * ```typescript
 * fillRoutePattern('/orders/:id', { id: '42' }) // '/orders/42'
 * fillRoutePattern('/docs/:path*', { path: 'guides/setup' }) // '/docs/guides/setup'
 * ```
 */
export function fillRoutePattern(pattern: string, params: RouteParams): string {
  return pattern
    .split('/')
    .map((segment) => {
      if (!segment.startsWith(':')) return segment
      const body = segment.slice(1)
      const name = body.endsWith('*') ? body.slice(0, -1) : body
      return params[name] ?? segment
    })
    .join('/')
}

/**
 * Matches a URL path against a route pattern and extracts parameters — each
 * one percent-decoded
 *
 * Pure function with no side effects
 *
 * @param pattern - Route pattern with optional dynamic segments (e.g., '/blog/:slug')
 * @param urlPath - Actual URL path to match (e.g., '/blog/hello-world')
 * @returns Match result with extracted parameters
 *
 * @example
 * ```typescript
 * // Static route
 * matchRoute('/about', '/about')
 * // Returns: { matched: true, params: {} }
 *
 * // Dynamic route with single parameter
 * matchRoute('/blog/:slug', '/blog/hello-world')
 * // Returns: { matched: true, params: { slug: 'hello-world' } }
 *
 * // Dynamic route with multiple parameters
 * matchRoute('/users/:userId/posts/:postId', '/users/123/posts/456')
 * // Returns: { matched: true, params: { userId: '123', postId: '456' } }
 *
 * // No match
 * matchRoute('/blog/:slug', '/products/123')
 * // Returns: { matched: false, params: {} }
 * ```
 */
export function matchRoute(pattern: string, urlPath: string): RouteMatch {
  // Static route - exact match (no parameters AND no wildcard)
  if (!pattern.includes(':') && !pattern.includes('*')) {
    return {
      matched: pattern === urlPath,
      params: {},
    }
  }

  // Dynamic route - use regex matching
  const regex = patternToRegex(pattern)
  const match = urlPath.match(regex)

  if (!match) {
    return {
      matched: false,
      params: {},
    }
  }

  // Extract parameter names and values
  const paramNames = extractParamNames(pattern)
  const paramValues = match.slice(1) // Remove full match, keep capture groups

  // Use reduce to build params object functionally (no mutation)
  const params = paramNames.reduce<Record<string, string>>((acc, name, i) => {
    const value = paramValues[i]
    if (name && value) {
      return { ...acc, [name]: decodeSegment(value) }
    }
    return acc
  }, {})

  return {
    matched: true,
    params,
  }
}

/** How closely one segment of a pattern names what it matches: written out, a parameter, the rest. */
const segmentRank = (segment: string, isLast: boolean): number => {
  if (isLast && (segment === '*' || (segment.startsWith(':') && segment.endsWith('*')))) return 2
  return segment.startsWith(':') ? 1 : 0
}

const segmentRanks = (pattern: string): readonly number[] =>
  pattern.split('/').map((segment, index, all) => segmentRank(segment, index === all.length - 1))

/**
 * Orders two route patterns by which answers an address both match: segment by
 * segment from the left, one written out comes before a parameter, and a
 * parameter before a catch-all. `0` for two patterns of the same shape, which a
 * stable sort leaves in the order they are declared.
 *
 * A pattern that ends where another goes on comes first. The two share no
 * address, so neither answers for the other; saying `0` there would let a sort
 * place a third pattern wrongly between them.
 */
export const compareRoutePatterns = (a: string, b: string): number => {
  const ranks = segmentRanks(a)
  const others = segmentRanks(b)
  const difference = ranks
    .map((rank, index) => rank - (others[index] ?? -1))
    .find((found) => found !== 0)
  return difference ?? ranks.length - others.length
}

/**
 * Finds the first matching route from a list of patterns, in the order given:
 * the pages' own table is sorted by {@link compareRoutePatterns} first
 *
 * Pure function with no side effects
 *
 * @param patterns - Array of route patterns to try
 * @param urlPath - URL path to match
 * @returns Index of matched pattern and extracted parameters, or undefined if no match
 *
 * @example
 * ```typescript
 * const patterns = ['/about', '/blog/:slug', '/products/:id']
 * const result = findMatchingRoute(patterns, '/blog/hello-world')
 * // Returns: { index: 1, params: { slug: 'hello-world' } }
 *
 * const result2 = findMatchingRoute(patterns, '/not-found')
 * // Returns: undefined
 * ```
 */
export function findMatchingRoute(
  patterns: readonly string[],
  urlPath: string
): { readonly index: number; readonly params: RouteParams } | undefined {
  // Each pattern is matched once: the first match carries its params out.
  return patterns.reduce<{ readonly index: number; readonly params: RouteParams } | undefined>(
    (found, pattern, index) => {
      if (found !== undefined || pattern === '') return found
      const match = matchRoute(pattern, urlPath)
      return match.matched ? { index, params: match.params } : undefined
    },
    undefined
  )
}
