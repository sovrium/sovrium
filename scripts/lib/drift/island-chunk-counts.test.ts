/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Unit tests for the per-island chunk-count ratchet (ADR-059, "Gates first").
 *
 * The counter and the ratchet each fail two ways. A grouping that mis-keys an
 * island compares it against nothing and reports the corpus as unbudgeted (or,
 * worse, pairs it with a sibling's row); a ratchet that accepts a raise turns
 * `--freeze-chunk-counts` into the one-command rubber stamp the gate exists to
 * refuse. Both directions are pinned here on fixture numbers, without a build.
 */

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { islandCeilingKey } from '../../drift/check-island-payload-budget'
import {
  CHUNK_COUNT_BASELINE_PATH,
  compareChunkCounts,
  freezeChunkCounts,
  groupChunkCounts,
  ratchetChunkCounts,
  readChunkCountBaseline,
} from './island-chunk-counts'

describe('groupChunkCounts', () => {
  test('keys each island by its hash-stripped name and counts its closure files', () => {
    const counts = groupChunkCounts(
      [
        { name: 'nav-menu-island-a1b2c3d4.js', fileCount: 44 },
        { name: 'menu-island-e5f6g7h8.js', fileCount: 73 },
      ],
      islandCeilingKey
    )
    expect(counts).toEqual({ 'menu-island': [73], 'nav-menu-island': [44] })
  })

  test('a key several chunks share holds one count per chunk, largest first', () => {
    const counts = groupChunkCounts(
      [
        { name: 'index-aaaaaaaa.js', fileCount: 9 },
        { name: 'index-bbbbbbbb.js', fileCount: 14 },
        { name: 'index-cccccccc.js', fileCount: 12 },
      ],
      islandCeilingKey
    )
    expect(counts).toEqual({ index: [14, 12, 9] })
  })
})

describe('compareChunkCounts', () => {
  test('equal counts pass with no drop', () => {
    expect(compareChunkCounts({ a: [10] }, { a: [10] })).toEqual({ failures: [], drops: [] })
  })

  test('a count above its frozen row fails and names both numbers', () => {
    const { failures } = compareChunkCounts({ 'menu-island': [74] }, { 'menu-island': [73] })
    expect(failures).toHaveLength(1)
    expect(failures[0]).toContain('CHUNK COUNT EXCEEDED for `menu-island`')
    expect(failures[0]).toContain('74 chunk(s), frozen at 73')
  })

  test('a count below its frozen row is slack: printed as a drop, never a failure', () => {
    expect(compareChunkCounts({ a: [8] }, { a: [10] })).toEqual({
      failures: [],
      drops: ['a 10 -> 8'],
    })
  })

  test('shared keys compare largest to largest, so a growing small member is still caught', () => {
    const { failures } = compareChunkCounts({ index: [14, 12] }, { index: [14, 9] })
    expect(failures).toHaveLength(1)
    expect(failures[0]).toContain('12 chunk(s), frozen at 9')
  })

  test('an island with no row is unbudgeted and fails', () => {
    const { failures } = compareChunkCounts({ a: [3], fresh: [5] }, { a: [3] })
    expect(failures).toEqual([expect.stringContaining('NO CHUNK COUNT for lazy island `fresh`')])
  })

  test('an extra chunk under a shared key fails as unbudgeted', () => {
    const { failures } = compareChunkCounts({ index: [9, 8] }, { index: [9] })
    expect(failures).toEqual([expect.stringContaining('NO CHUNK COUNT for chunk 2 of `index`')])
  })

  test('rows whose island is gone fail as stale, whole key or one member', () => {
    expect(compareChunkCounts({ a: [3] }, { a: [3], gone: [4] }).failures).toEqual([
      expect.stringContaining('STALE CHUNK COUNT for `gone`'),
    ])
    expect(compareChunkCounts({ index: [9] }, { index: [9, 8] }).failures).toEqual([
      expect.stringContaining('STALE CHUNK COUNT(S) for `index`'),
    ])
  })
})

describe('ratchetChunkCounts', () => {
  test('lowers rows, adds new islands and drops vanished ones', () => {
    expect(ratchetChunkCounts({ a: [8], fresh: [5] }, { a: [10], gone: [4] })).toEqual({
      ok: true,
      counts: { a: [8], fresh: [5] },
    })
  })

  test('REFUSES when any row would rise, naming the row', () => {
    const result = ratchetChunkCounts({ a: [8], b: [12] }, { a: [10], b: [11] })
    expect(result).toEqual({ ok: false, refusals: ['`b` would rise from 11 to 12 chunk(s)'] })
  })

  test('refuses a rise hidden in a shared key', () => {
    expect(ratchetChunkCounts({ index: [14, 10] }, { index: [14, 9] }).ok).toBe(false)
  })
})

const withTempBaseline = (body: unknown, run: (path: string) => void): void => {
  const dir = mkdtempSync(join(tmpdir(), 'sovrium-chunk-counts-'))
  const path = join(dir, 'island-chunk-counts.json')
  writeFileSync(path, JSON.stringify(body))
  try {
    run(path)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

describe('freezeChunkCounts and the baseline file', () => {
  test('a refused freeze throws and leaves the file untouched', () => {
    withTempBaseline({ $comment: 'c', counts: { a: [10] } }, (path) => {
      const before = readFileSync(path, 'utf-8')
      const baseline = readChunkCountBaseline(path)
      expect(() => freezeChunkCounts({ a: [11] }, baseline, path)).toThrow(
        /refusing to freeze island chunk counts: `a` would rise from 10 to 11/
      )
      expect(readFileSync(path, 'utf-8')).toBe(before)
    })
  })

  test('an accepted freeze writes the lowered rows and keeps the comment', () => {
    withTempBaseline({ $comment: 'what it is', counts: { a: [10] } }, (path) => {
      freezeChunkCounts({ a: [7] }, readChunkCountBaseline(path), path)
      expect(readChunkCountBaseline(path)).toEqual({ $comment: 'what it is', counts: { a: [7] } })
    })
  }, 30_000)

  test('a freeze drops the reason of a row that went down or away, and keeps the others', () => {
    const baseline = {
      $comment: 'c',
      reasons: { a: 'shares a module', b: 'shares another', gone: 'was here' },
      counts: { a: [10], b: [4, 2], gone: [3] },
    }
    withTempBaseline(baseline, (path) => {
      freezeChunkCounts({ a: [7], b: [4, 2] }, readChunkCountBaseline(path), path)
      expect(readChunkCountBaseline(path)).toEqual({
        $comment: 'c',
        reasons: { b: 'shares another' },
        counts: { a: [7], b: [4, 2] },
      })
    })
  }, 30_000)

  test('a reason that names no row, or says nothing, is refused', () => {
    withTempBaseline({ $comment: 'c', reasons: { b: 'why' }, counts: { a: [1] } }, (path) => {
      expect(() => readChunkCountBaseline(path)).toThrow(/names no row of `counts`: b/)
    })
    withTempBaseline({ $comment: 'c', reasons: { a: ' ' }, counts: { a: [1] } }, (path) => {
      expect(() => readChunkCountBaseline(path)).toThrow(/`reasons` must be/)
    })
  })

  test('a malformed or empty baseline is refused rather than budgeting nothing', () => {
    withTempBaseline({ counts: { a: [10] } }, (path) => {
      expect(() => readChunkCountBaseline(path)).toThrow(/not a chunk-count baseline/)
    })
    withTempBaseline({ $comment: 'c', counts: {} }, (path) => {
      expect(() => readChunkCountBaseline(path)).toThrow(/not a chunk-count baseline/)
    })
    withTempBaseline({ $comment: 'c', counts: { a: [0] } }, (path) => {
      expect(() => readChunkCountBaseline(path)).toThrow(/not a chunk-count baseline/)
    })
  })

  test('the committed baseline reads, and holds the two islands ADR-059 names', () => {
    const { counts } = readChunkCountBaseline(CHUNK_COUNT_BASELINE_PATH)
    expect(counts['nav-menu-island']).toBeDefined()
    expect(counts['menu-island']).toBeDefined()
  })
})
