/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Every island on a page shares ONE QueryClient (`getPageQueryClient`). That is
 * safe only while no island invalidates or resets the cache WITHOUT naming a
 * `queryKey`: a key-less `invalidateQueries()` in one island would refetch every
 * other island's data on the page. This test holds that line over the whole
 * island tree.
 *
 * One cache-wide call is sanctioned, and it is not a key-less invalidation:
 * `staleInactivePageQueries` (`runtime/query-client.ts`) invalidates only the
 * INACTIVE queries — those no mounted island reads — through
 * `getQueryCache().findAll({ type: 'inactive' })`, when a client-side
 * navigation swaps a surface out. Active readers are never touched by it.
 */

import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, test } from 'bun:test'

const ISLANDS_ROOT = join(import.meta.dir, '..')
const GUARDED_CALL = /\.(invalidateQueries|resetQueries)\s*\(/g

const sourceFiles = (dir: string): readonly string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return sourceFiles(path)
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : []
  })

/** The text between a call's opening parenthesis and its matching close. */
const argumentText = (source: string, openIndex: number): string => {
  const close = Array.from(source.slice(openIndex + 1)).reduce<{
    readonly depth: number
    readonly end: number | undefined
  }>(
    (acc, char, index) => {
      if (acc.end !== undefined) return acc
      if (char === '(') return { ...acc, depth: acc.depth + 1 }
      if (char !== ')') return acc
      return acc.depth === 0 ? { ...acc, end: index } : { ...acc, depth: acc.depth - 1 }
    },
    { depth: 0, end: undefined }
  ).end
  return source.slice(openIndex + 1, openIndex + 1 + (close ?? 0))
}

/** Every guarded call in `source` whose arguments name no `queryKey`. */
const findKeylessInvalidations = (source: string): readonly string[] =>
  Array.from(source.matchAll(GUARDED_CALL))
    .filter(
      (match) => !/\bqueryKey\b/.test(argumentText(source, match.index + match[0].length - 1))
    )
    .map((match) => match[1] ?? '')

describe('island query invalidation always names a key', () => {
  test('the detector flags a key-less call and accepts a keyed one', () => {
    expect(findKeylessInvalidations('queryClient.invalidateQueries()')).toEqual([
      'invalidateQueries',
    ])
    expect(findKeylessInvalidations('qc.resetQueries({})')).toEqual(['resetQueries'])
    expect(findKeylessInvalidations("qc.invalidateQueries({ queryKey: ['a', f(b)] })")).toEqual([])
    expect(findKeylessInvalidations('void qc.invalidateQueries({ queryKey })')).toEqual([])
  })

  test('no island invalidates or resets the shared page cache without a queryKey', () => {
    const files = sourceFiles(ISLANDS_ROOT)
    expect(files.length).toBeGreaterThan(100)
    const offenders = files.flatMap((file) =>
      findKeylessInvalidations(readFileSync(file, 'utf8')).map(
        (call) => `${relative(ISLANDS_ROOT, file)}: ${call}`
      )
    )
    expect(offenders).toEqual([])
  })
})
