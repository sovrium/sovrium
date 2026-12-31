/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, test } from 'bun:test'
import {
  checkQueryFreeIslands,
  QUERY_FREE_ISLANDS,
  QUERY_OBSERVER_MARKER,
} from './query-free-islands'

const dirs: string[] = []
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true })
})

/** A fake build: one root per query-free island, a plain chunk and an observer chunk. */
const build = () => {
  const dir = mkdtempSync(join(tmpdir(), 'sovrium-query-free-islands-'))
  dirs.push(dir)
  const write = (name: string, text: string): string => {
    const path = join(dir, name)
    writeFileSync(path, text)
    return path
  }
  const plain = write('island-client-aaaaaaaa.js', 'export const a=1')
  const observer = write('island-client-bbbbbbbb.js', `x.${QUERY_OBSERVER_MARKER}=!0`)
  const roots = QUERY_FREE_ISLANDS.map((key) => write(`${key}-cccccccc.js`, 'export{}'))
  const closures = new Map(roots.map((root) => [root, new Set([root, plain])]))
  return { dir, roots: new Set(roots), closures, observer }
}

describe('checkQueryFreeIslands', () => {
  test('passes when no listed island reaches the observer', () => {
    const b = build()
    const closureOf = (root: string) => b.closures.get(root) ?? new Set<string>()
    expect(checkQueryFreeIslands(b.dir, b.roots, closureOf)).toEqual([])
  })

  test('names the island whose mount closure holds the observer', () => {
    const b = build()
    const badge = [...b.roots].find((r) => r.includes('sidebar-badge-island')) ?? ''
    const closureOf = (root: string) =>
      root === badge ? new Set([root, b.observer]) : (b.closures.get(root) ?? new Set<string>())
    const findings = checkQueryFreeIslands(b.dir, b.roots, closureOf)
    expect(findings).toHaveLength(1)
    expect(findings[0]).toContain('sidebar-badge-island')
    expect(findings[0]).toContain('island-client-bbbbbbbb.js')
  })

  test('a listed island that is not built is stale', () => {
    const b = build()
    const roots = new Set([...b.roots].filter((r) => !r.includes('sidebar-drawer-island')))
    const closureOf = (root: string) => b.closures.get(root) ?? new Set<string>()
    const findings = checkQueryFreeIslands(b.dir, roots, closureOf)
    expect(findings).toHaveLength(1)
    expect(findings[0]).toContain('sidebar-drawer-island')
  })

  test('a marker that matches no chunk fails instead of passing vacuously', () => {
    const b = build()
    rmSync(b.observer)
    const closureOf = (root: string) => b.closures.get(root) ?? new Set<string>()
    const findings = checkQueryFreeIslands(b.dir, b.roots, closureOf)
    expect(findings).toHaveLength(1)
    expect(findings[0]).toContain('MATCHES NO BUILT CHUNK')
  })
})
