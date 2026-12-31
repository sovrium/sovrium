/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  assertConfigIsTree,
  findSharedReferencePath,
  sharedReferenceMessage,
} from './shared-reference-guard'

/**
 * The budget a separation-sized run must meet, in milliseconds. The input is
 * sized so an unguarded walk would take over ten seconds while the correct code
 * takes a few milliseconds alone, so a second tells the two apart with load
 * headroom.
 */
const SEPARATION_BUDGET_MS = 1000

/** One run of `work`, timed. */
const timedRun = <A>(work: () => A): { readonly value: A; readonly ms: number } => {
  const started = performance.now()
  const value = work()
  return { value, ms: performance.now() - started }
}

/**
 * The fastest of up to three timed runs, stopping at the first within the
 * budget (code that met it once has the right cost) or past ten times it (no
 * load explains that; only an unguarded walk does).
 */
const fastestRun = <A>(
  work: () => A,
  attemptsLeft = 3
): { readonly value: A; readonly ms: number } => {
  const run = timedRun(work)
  if (attemptsLeft <= 1 || run.ms <= SEPARATION_BUDGET_MS || run.ms > SEPARATION_BUDGET_MS * 10) {
    return run
  }
  const next = fastestRun(work, attemptsLeft - 1)
  return next.ms < run.ms ? next : run
}

/**
 * Build a fan-out-3 YAML alias bomb of `levels` amplification levels.
 *
 * Level 0 anchors a 3-element leaf array; each further level anchors an array of
 * three containers that all alias the previous anchor, so the number of
 * reachable PATHS multiplies by ~9 per level while the document grows linearly.
 */
const buildAliasBomb = (levels: number): string => {
  const leaf = [
    '      - type: container',
    '        children: &a0',
    ...Array.from({ length: 3 }, () => '          - { type: text, content: x }'),
  ]
  const amplifiers = Array.from({ length: Math.max(levels - 1, 0) }, (_unused, index) => {
    const level = index + 1
    return [
      '      - type: container',
      `        children: &a${level}`,
      ...Array.from(
        { length: 3 },
        () => `          - { type: container, children: *a${level - 1} }`
      ),
    ]
  }).flat()

  return [
    'name: bomb-app',
    'pages:',
    '  - path: /',
    '    name: home',
    '    components:',
    ...leaf,
    ...amplifiers,
    '',
  ].join('\n')
}

describe('findSharedReferencePath', () => {
  test('returns undefined for a tree', () => {
    expect(
      findSharedReferencePath({ name: 'x', tables: [{ name: 'a', fields: [] }] })
    ).toBeUndefined()
  })

  test('returns undefined for primitives and null', () => {
    expect(findSharedReferencePath(null)).toBeUndefined()
    expect(findSharedReferencePath('a string')).toBeUndefined()
    expect(findSharedReferencePath(42)).toBeUndefined()
    expect(findSharedReferencePath(undefined)).toBeUndefined()
  })

  test('reports the path of a node reachable twice', () => {
    const shared = { type: 'text' }
    expect(findSharedReferencePath({ a: shared, b: shared })).toBe('$.b')
  })

  test('reports an array element reachable twice with array-index notation', () => {
    const shared = [1, 2, 3]
    expect(findSharedReferencePath({ pages: [{ kids: shared }, { kids: shared }] })).toBe(
      '$.pages[1].kids'
    )
  })

  /**
   * THE non-regression case. Two sibling objects with byte-identical VALUES are
   * the single most common shape in any real config — two tables each declaring
   * a `title` field. The guard keys on `===` identity, so they must pass.
   */
  test('does not flag distinct objects that merely have identical values', () => {
    const twins = {
      name: 'twins',
      tables: [
        { name: 'a', fields: [{ name: 'title', type: 'single-line-text' }] },
        { name: 'b', fields: [{ name: 'title', type: 'single-line-text' }] },
      ],
    }
    expect(JSON.stringify(twins.tables[0])).not.toBe(JSON.stringify(twins.tables[1]))
    expect(JSON.stringify(twins.tables[0]?.fields)).toBe(JSON.stringify(twins.tables[1]?.fields))
    expect(twins.tables[0]?.fields).not.toBe(twins.tables[1]?.fields)
    expect(findSharedReferencePath(twins)).toBeUndefined()
  })

  test('does not flag repeated empty objects and arrays', () => {
    expect(findSharedReferencePath({ a: {}, b: {}, c: [], d: [] })).toBeUndefined()
  })

  test('does not flag repeated primitive values', () => {
    expect(findSharedReferencePath({ a: 'same', b: 'same', c: 1, d: 1 })).toBeUndefined()
  })

  test('flags a YAML alias bomb parsed by Bun.YAML', () => {
    const parsed = Bun.YAML.parse(buildAliasBomb(3))
    expect(findSharedReferencePath(parsed)).toBeDefined()
  })

  test('does not flag the same document with the aliases expanded by a JSON round-trip', () => {
    // JSON has no sharing construct, so serializing the bomb materializes every
    // alias into its own object — proving the guard reacts to SHARING, not to
    // the repetition the bomb produces.
    const parsed = Bun.YAML.parse(buildAliasBomb(3))
    expect(findSharedReferencePath(JSON.parse(JSON.stringify(parsed)))).toBeUndefined()
  })

  /**
   * The load-bearing performance claim. The walk must exit at the FIRST
   * collision, so its cost is bounded by the distinct nodes seen before that
   * point and is independent of the exponential expansion behind it. An 8-level
   * bomb expands to billions of reachable paths, which a traversal could not
   * walk in hours; the early exit measures well under a millisecond, so a
   * one-second budget tells them apart under any load.
   */
  test('exits early on a deep bomb instead of traversing the expansion', () => {
    const parsed = Bun.YAML.parse(buildAliasBomb(8))
    const { value: found, ms } = fastestRun(() => findSharedReferencePath(parsed))
    expect(found).toBeDefined()
    expect(ms).toBeLessThan(SEPARATION_BUDGET_MS)
  })
})

describe('assertConfigIsTree', () => {
  test('accepts a tree', () => {
    expect(() => assertConfigIsTree({ name: 'x', pages: [] })).not.toThrow()
  })

  test('throws a message naming the alias construct and pointing at $ref', () => {
    const shared = { type: 'text' }
    expect(() => assertConfigIsTree({ a: shared, b: shared })).toThrow(/alias/i)
    expect(() => assertConfigIsTree({ a: shared, b: shared })).toThrow(/\$ref/)
  })
})

describe('sharedReferenceMessage', () => {
  test('names the offending path', () => {
    expect(sharedReferenceMessage('$.pages[1].children')).toContain('$.pages[1].children')
  })

  /** The spec matches the surfaced error against this vocabulary. */
  test('uses the vocabulary an author can search for', () => {
    expect(sharedReferenceMessage('$.x')).toMatch(/alias|anchor|shared|reference/i)
  })
})
