/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import {
  ORIGIN_SNAPSHOT_ID,
  analyseChain,
  evaluateChains,
  readDialectLinks,
  runMigrationSnapshotChain,
} from './check-migration-snapshot-chain'
import type { SnapshotLink } from './check-migration-snapshot-chain'

const link = (folder: string, id: string, prevIds: readonly string[]): SnapshotLink => ({
  folder,
  id,
  prevIds,
})

describe('Migration Snapshot Chain', () => {
  test('the real tree has one head per dialect', () => {
    const outcome = runMigrationSnapshotChain()
    expect(outcome.report).toContain('drizzle: ')
    expect(outcome.report).toContain('drizzle/sqlite: ')
    expect(outcome.ok).toBe(true)
  })

  test('a linear chain, and a fork closed by a merge, are one head', () => {
    expect(
      analyseChain('d', [link('1', 'a', [ORIGIN_SNAPSHOT_ID]), link('2', 'b', ['a'])]).problems
    ).toEqual([])
    const merged = analyseChain('d', [
      link('1', 'a', [ORIGIN_SNAPSHOT_ID]),
      link('2', 'b', ['a']),
      link('3', 'c', ['a']),
      link('4', 'd', ['b', 'c']),
    ])
    expect(merged.problems).toEqual([])
    expect(merged.heads.map((head) => head.id)).toEqual(['d'])
  })

  test('the 2026-11-25 shape: a merge left dangling beside a later merge is two heads', () => {
    // F forks into W and B; R merges W+B; the W chain carries on to A, which
    // merges B again. R is named by nobody.
    const report = analyseChain('drizzle/sqlite', [
      link('f', 'F', [ORIGIN_SNAPSHOT_ID]),
      link('w', 'W', ['F']),
      link('b', 'B', ['F']),
      link('i', 'I', ['W']),
      link('r', 'R', ['W', 'B']),
      link('a', 'A', ['B', 'I']),
    ])
    expect(report.heads.map((head) => head.folder)).toEqual(['r', 'a'])
    const outcome = evaluateChains([report])
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain('drizzle/sqlite: 2 heads, expected exactly one')
    expect(outcome.report).toContain('head drizzle/sqlite/r (R)')
    // The repair: A merges R instead of B.
    const repaired = analyseChain('drizzle/sqlite', [
      link('f', 'F', [ORIGIN_SNAPSHOT_ID]),
      link('w', 'W', ['F']),
      link('b', 'B', ['F']),
      link('i', 'I', ['W']),
      link('r', 'R', ['W', 'B']),
      link('a', 'A', ['R', 'I']),
    ])
    expect(repaired.problems).toEqual([])
  })

  test('an unresolved parent, a duplicate id, a missing id and a cycle all fail', () => {
    expect(analyseChain('d', [link('1', 'a', ['ghost'])]).problems).toEqual([
      'd/1: prevIds names ghost, which no snapshot carries',
    ])
    expect(
      analyseChain('d', [link('1', 'a', [ORIGIN_SNAPSHOT_ID]), link('2', 'a', ['a'])]).problems
    ).toContain('d/2: id a is also the id of 1')
    expect(analyseChain('d', [link('1', '', [ORIGIN_SNAPSHOT_ID])]).problems).toContain(
      'd/1: snapshot has no id'
    )
    expect(analyseChain('d', [link('1', 'a', ['b']), link('2', 'b', ['a'])]).problems[0]).toContain(
      '0 heads, expected exactly one (the graph is a cycle)'
    )
  })

  test('reads only folders holding a snapshot.json, in name order', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sovrium-snapshot-chain-'))
    try {
      mkdirSync(join(dir, '20260102000000_b'))
      mkdirSync(join(dir, '20260101000000_a'))
      mkdirSync(join(dir, 'sqlite'))
      writeFileSync(
        join(dir, '20260102000000_b', 'snapshot.json'),
        JSON.stringify({ id: 'b', prevIds: ['a'] })
      )
      writeFileSync(
        join(dir, '20260101000000_a', 'snapshot.json'),
        JSON.stringify({ id: 'a', prevIds: [ORIGIN_SNAPSHOT_ID] })
      )
      expect(readDialectLinks(dir)).toEqual([
        link('20260101000000_a', 'a', [ORIGIN_SNAPSHOT_ID]),
        link('20260102000000_b', 'b', ['a']),
      ])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
