/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { discoverUnitTestFiles, fnv1a, partition, prove, shardOf } from './unit-shards'

let scratch = ''

const touch = (rel: string, text = ''): void => {
  mkdirSync(join(scratch, rel, '..'), { recursive: true })
  writeFileSync(join(scratch, rel), text)
}

beforeEach(() => {
  scratch = mkdtempSync(join(tmpdir(), 'sovrium-unit-shards-'))
})

afterEach(() => {
  rmSync(scratch, { recursive: true, force: true })
})

describe('discoverUnitTestFiles', () => {
  test('keeps what `bun test .test.ts .test.tsx` runs and drops what bunfig ignores', () => {
    touch('src/a.test.ts')
    touch('src/b.test.tsx')
    touch('scripts/c.test.ts')
    touch('specs/host.test.ts')
    touch('src/not-a-test.ts')
    touch('specs/e2e.spec.ts')
    touch('vendor/effect/x.test.ts')
    touch('node_modules/pkg/z.test.ts')
    touch('.claude/worktrees/agent-1/src/a.test.ts')
    expect(discoverUnitTestFiles(scratch)).toEqual([
      'scripts/c.test.ts',
      'specs/host.test.ts',
      'src/a.test.ts',
      'src/b.test.tsx',
    ])
  })
})

describe('partition', () => {
  const files = Array.from({ length: 400 }, (_, i) => `src/area-${i % 17}/file-${i}.test.ts`)

  test('is total and disjoint, and the proof says so', () => {
    const { shards } = partition(files, 2, () => false)
    expect(prove(files, shards)).toEqual({ ok: true, problems: [] })
    expect(shards[0]!.length + shards[1]!.length).toBe(files.length)
  })

  test('is roughly balanced by count', () => {
    const { shards } = partition(files, 2, () => false)
    expect(Math.abs(shards[0]!.length - shards[1]!.length)).toBeLessThan(files.length * 0.2)
  })

  test('pins every PostgreSQL-lane file to shard 1', () => {
    const pg = new Set(files.filter((_, i) => i % 50 === 0))
    const { shards, pgLane } = partition(files, 2, (rel) => pg.has(rel))
    expect(pgLane).toHaveLength(pg.size)
    for (const rel of pg) expect(shards[0]).toContain(rel)
  })

  test('adding a file never moves another', () => {
    const before = partition(files, 2, () => false)
    const after = partition([...files, 'src/new/brand-new.test.ts'], 2, () => false)
    for (const rel of files) {
      expect(after.shards[0]!.includes(rel)).toBe(before.shards[0]!.includes(rel))
    }
  })

  test('rejects a nonsensical shard count', () => {
    expect(() => partition(files, 0, () => false)).toThrow('shard count')
  })
})

describe('prove', () => {
  test('names a duplicated file, a missing one and a stranger', () => {
    const proof = prove(['a.test.ts', 'b.test.ts'], [['a.test.ts', 'c.test.ts'], ['a.test.ts']])
    expect(proof.ok).toBe(false)
    expect(proof.problems).toContain('a.test.ts is in shard 1 AND shard 2')
    expect(proof.problems).toContain('b.test.ts is in no shard')
    expect(proof.problems).toContain('c.test.ts is not a unit file')
  })

  test('an empty discovery is a failure, not a vacuous pass', () => {
    expect(prove([], [[], []]).ok).toBe(false)
  })
})

describe('fnv1a / shardOf', () => {
  test('is deterministic and platform-free', () => {
    expect(fnv1a('')).toBe(0x81_1c_9d_c5)
    expect(fnv1a('a')).toBe(0xe4_0c_29_2c)
    expect(shardOf('x.test.ts', 2, false)).toBe(shardOf('x.test.ts', 2, false))
    expect(shardOf('anything.test.ts', 2, true)).toBe(0)
  })
})
