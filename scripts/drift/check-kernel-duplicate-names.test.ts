/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  declaredNames,
  evaluateDuplicates,
  findDuplicates,
  runKernelDuplicateNames,
  type KernelSource,
} from './check-kernel-duplicate-names'

const source = (path: string, text: string): KernelSource => ({
  path: `src/domain/kernel/${path}`,
  text,
})

describe('declaredNames', () => {
  test('every exported declaration kind, and no re-export or private name', () => {
    expect(
      declaredNames(
        source(
          'url/x.ts',
          'export const a = 1, b = 2\nexport function c() {}\nexport class D {}\n' +
            'export interface E {}\nexport type F = 1\nexport enum G { X }\n' +
            "const h = 1\nexport { h }\nexport { i } from './i'"
        )
      )
    ).toEqual(['a', 'b', 'c', 'D', 'E', 'F', 'G'])
  })
})

describe('findDuplicates', () => {
  test('a name in two topics is a duplicate; two files of one topic are not', () => {
    const duplicates = findDuplicates([
      source('format/a.ts', 'export const canonicalJson = 1'),
      source('sanitize/b.ts', 'export const canonicalJson = 2'),
      source('url/c.ts', 'export const parseUrl = 1'),
      source('url/d.ts', 'export const parseUrl = 2'),
    ])
    expect([...duplicates.keys()]).toEqual(['canonicalJson'])
  })
})

describe('evaluateDuplicates', () => {
  const twice = findDuplicates([
    source('format/a.ts', 'export const x = 1'),
    source('url/b.ts', 'export const x = 2'),
  ])

  test('a new duplicate fails and names both files and the fix', () => {
    const outcome = evaluateDuplicates(twice, [])
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain('src/domain/kernel/format/a.ts')
    expect(outcome.report).toContain('import it')
  })

  test('a frozen duplicate passes; a pruned one is stale', () => {
    expect(evaluateDuplicates(twice, [{ name: 'x', topics: ['url', 'format'] }]).ok).toBe(true)
    const stale = evaluateDuplicates(new Map(), [{ name: 'x', topics: ['format', 'url'] }])
    expect(stale.ok).toBe(false)
    expect(stale.report).toContain('--update-baseline')
  })

  test('a frozen duplicate that spreads to a third topic fails', () => {
    const thrice = findDuplicates([
      source('format/a.ts', 'export const x = 1'),
      source('url/b.ts', 'export const x = 2'),
      source('sql/c.ts', 'export const x = 3'),
    ])
    expect(evaluateDuplicates(thrice, [{ name: 'x', topics: ['format', 'url'] }]).ok).toBe(false)
  })
})

test('the real kernel matches its baseline', () => {
  expect(runKernelDuplicateNames().ok).toBe(true)
})
