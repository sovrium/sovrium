/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { censusByDirectory, listSpecFiles, parseShard, shardFiles } from './e2e-shard-list'

const REPO_ROOT = new URL('../..', import.meta.url).pathname

describe('shardFiles', () => {
  test('deals the files out in turn, so each shard holds every other one', () => {
    const files = ['a/1.spec.ts', 'a/2.spec.ts', 'a/3.spec.ts', 'b/1.spec.ts', 'b/2.spec.ts']
    expect(shardFiles(files, 1, 2)).toEqual(['a/1.spec.ts', 'a/3.spec.ts', 'b/2.spec.ts'])
    expect(shardFiles(files, 2, 2)).toEqual(['a/2.spec.ts', 'b/1.spec.ts'])
  })

  test('the real suite: the shards are a total, disjoint partition of the spec files', () => {
    const all = listSpecFiles(REPO_ROOT)
    expect(all.length).toBeGreaterThan(500)
    const one = shardFiles(all, 1, 2)
    const two = shardFiles(all, 2, 2)
    expect(new Set([...one, ...two]).size).toBe(all.length)
    expect(one.length + two.length).toBe(all.length)
    expect(one.filter((file) => two.includes(file))).toEqual([])
  })

  test('the real suite: every large directory is split between the shards, not given to one', () => {
    const all = listSpecFiles(REPO_ROOT)
    const one = censusByDirectory(shardFiles(all, 1, 2))
    const two = censusByDirectory(shardFiles(all, 2, 2))
    for (const [dir, total] of censusByDirectory(all)) {
      if (total < 20) continue
      const a = one.get(dir) ?? 0
      const b = two.get(dir) ?? 0
      expect({ dir, gap: Math.abs(a - b) <= 1 }).toEqual({ dir, gap: true })
    }
  })

  test('lists paths relative to specs/, sorted, without the perf tier', () => {
    const all = listSpecFiles(REPO_ROOT)
    expect(all.every((file) => !file.startsWith('specs/') && file.endsWith('.spec.ts'))).toBe(true)
    expect(all.some((file) => file.startsWith('perf/'))).toBe(false)
    expect([...all].toSorted((a, b) => (a < b ? -1 : a > b ? 1 : 0))).toEqual([...all])
  })
})

describe('parseShard', () => {
  test('reads n/m and refuses anything else', () => {
    expect(parseShard('1/2')).toEqual({ index: 1, total: 2 })
    expect(parseShard('2/2')).toEqual({ index: 2, total: 2 })
    expect(parseShard('3/2')).toBeUndefined()
    expect(parseShard('0/2')).toBeUndefined()
    expect(parseShard('1-of-2')).toBeUndefined()
    expect(parseShard(undefined)).toBeUndefined()
  })
})
