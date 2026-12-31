/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { composePublishedOrigin } from './published-origin'

/** Compose an address around `size` slashes that do not end the value. */
const compose = (size: number): { readonly result: string; readonly expected: string } => {
  const slashes = '/'.repeat(size)
  return {
    result: composePublishedOrigin(`https://acme.example${slashes}x`, `${slashes}x${slashes}`),
    expected: `https://acme.example${slashes}x`,
  }
}

/**
 * The budget one compose at {@link LINEAR_SIZE} slashes must meet, in
 * milliseconds. The linear scan takes a few milliseconds at this size and a
 * quadratic shape over a minute, so one second leaves the scan ample headroom
 * under load and still sits far below what a quadratic shape needs on any
 * machine. A ratio between two sizes does not hold that separation: its
 * denominator is a fraction of a millisecond, which one scheduler stall under
 * load doubles.
 */
const LINEAR_BUDGET_MS = 1000
const LINEAR_SIZE = 200_000

/** One compose at `size`, timed. */
const timedCompose = (size: number): ReturnType<typeof compose> & { readonly ms: number } => {
  const started = performance.now()
  const composed = compose(size)
  return { ...composed, ms: performance.now() - started }
}

/**
 * The fastest of up to three timed composes at `size`, stopping at the first run
 * within the budget (a scan that met it once is linear) or past ten times it (no
 * load explains that; only a quadratic shape does).
 */
const fastestRun = (size: number, attemptsLeft = 3): ReturnType<typeof timedCompose> => {
  const run = timedCompose(size)
  if (attemptsLeft <= 1 || run.ms <= LINEAR_BUDGET_MS || run.ms > LINEAR_BUDGET_MS * 10) return run
  const next = fastestRun(size, attemptsLeft - 1)
  return next.ms < run.ms ? next : run
}

describe('composePublishedOrigin', () => {
  test('appends the base path to a host-only base URL', () => {
    expect(composePublishedOrigin('https://acme.example', '/docs')).toBe(
      'https://acme.example/docs'
    )
  })

  test('keeps a base URL that already ends with the base path', () => {
    expect(composePublishedOrigin('https://example.com/myapp', '/myapp')).toBe(
      'https://example.com/myapp'
    )
    expect(composePublishedOrigin('https://example.com/myapp/', 'myapp/')).toBe(
      'https://example.com/myapp'
    )
  })

  test('returns the base URL without a trailing slash when there is no base path', () => {
    expect(composePublishedOrigin('https://acme.example/')).toBe('https://acme.example')
    expect(composePublishedOrigin('https://acme.example', '/')).toBe('https://acme.example')
    expect(composePublishedOrigin('https://acme.example', '')).toBe('https://acme.example')
  })

  test('normalises a base path given without its leading slash', () => {
    expect(composePublishedOrigin('https://acme.example', 'docs')).toBe('https://acme.example/docs')
  })

  test('appends the base path under a URL that carries a different path', () => {
    expect(composePublishedOrigin('https://acme.example/team', '/docs')).toBe(
      'https://acme.example/team/docs'
    )
  })

  test('is idempotent', () => {
    const once = composePublishedOrigin('https://acme.example', '/docs')
    expect(composePublishedOrigin(once, '/docs')).toBe(once)
  })

  // The accept and trim set of the scanner, one row per spelling.
  test.each([
    ['https://acme.example///', '///docs///', 'https://acme.example/docs'],
    ['https://acme.example', '////', 'https://acme.example'],
    ['https://acme.example/a//b//', ' /a//b/ ', 'https://acme.example/a//b'],
    ['///', 'x', '/x'],
    ['', '', ''],
    ['https://acme.example/docs', 'docs//', 'https://acme.example/docs'],
    ['not a url/', '/docs', 'not a url/docs'],
    ['https://acme.example/é/', '/é', 'https://acme.example/é/é'],
    ['https://acme.example', undefined, 'https://acme.example'],
  ] as const)('trims %p with %p exactly as before', (baseUrl, basePath, expected) => {
    expect(composePublishedOrigin(baseUrl, basePath)).toBe(expected)
  })

  test('stays linear on a long run of slashes that does not end the value', () => {
    // Linearity by a budget the two shapes sit four orders of magnitude apart
    // on, never by a ratio a loaded machine can bend (see LINEAR_BUDGET_MS).
    const { result, expected, ms } = fastestRun(LINEAR_SIZE)
    expect(result).toBe(expected)
    expect(ms).toBeLessThan(LINEAR_BUDGET_MS)
  }, 10_000)
})
