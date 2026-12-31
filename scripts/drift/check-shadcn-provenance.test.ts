/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { REAL_TREE_TEST_TIMEOUT_MS } from '../lib/real-tree-test-budget'
import {
  MIT_NOTICE_MARKER,
  evaluateProvenance,
  hasUnreadableNotice,
  parseProvenance,
  runShadcnProvenance,
  type ProvenanceInput,
} from './check-shadcn-provenance'

const input = (over: Partial<ProvenanceInput> = {}): ProvenanceInput => ({
  rows: [],
  problems: [],
  notices: new Map(),
  unreadable: [],
  unreadableAllowed: [],
  exists: () => true,
  licencePresent: true,
  snapshotFiles: [],
  ...over,
})

const ROW = { file: 'src/presentation/islands/parts/x.tsx', upstream: 'button', commit: 'abc123' }

describe('Shadcn Provenance', () => {
  test(
    'the real tree is green',
    () => {
      expect(runShadcnProvenance().ok).toBe(true)
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )

  test('the notice marker reads the cited commit', () => {
    const text =
      '/**\n * Adapted from shadcn/ui button (https://ui.shadcn.com), registry commit 4f2a9c1.\n */'
    expect(MIT_NOTICE_MARKER.exec(text)?.[1]).toBe('4f2a9c1')
  })

  test('(a) a notice with no row fails, even on an empty baseline', () => {
    const outcome = evaluateProvenance(input({ notices: new Map([[ROW.file, 'abc123']]) }))
    expect(outcome.report).toContain('(a) ORPHAN NOTICE')
  })

  test('(b) a row with no file fails', () => {
    const outcome = evaluateProvenance(input({ rows: [ROW], exists: () => false }))
    expect(outcome.report).toContain('(b) DEAD ROW')
  })

  test('(c) a copied row whose file lacks the notice, or cites another commit, fails', () => {
    expect(evaluateProvenance(input({ rows: [ROW] })).report).toContain('carries no MIT notice')
    expect(
      evaluateProvenance(input({ rows: [ROW], notices: new Map([[ROW.file, 'zzz']]) })).report
    ).toContain('cites registry commit zzz')
  })

  test('(d) the licence must exist once a snapshot or a row does', () => {
    const outcome = evaluateProvenance(
      input({
        licencePresent: false,
        snapshotFiles: ['scripts/baselines/shadcn-registry/index.json'],
      })
    )
    expect(outcome.report).toContain('(d) LICENCE')
    expect(evaluateProvenance(input({ licencePresent: false })).ok).toBe(true)
  })

  test('(e) with rows, every snapshot file needs one; a snapshot row needs no notice', () => {
    const snap = 'scripts/baselines/shadcn-registry/index.json'
    const notices = new Map([[ROW.file, 'abc123']])
    const missing = evaluateProvenance(input({ rows: [ROW], notices, snapshotFiles: [snap] }))
    expect(missing.report).toContain(`(e) SNAPSHOT: ${snap}`)
    const listed = evaluateProvenance(
      input({
        rows: [ROW, { file: snap, upstream: 'base-nova', commit: '4.21.4' }],
        notices,
        snapshotFiles: [snap],
      })
    )
    expect(listed.ok).toBe(true)
  })

  test('(f) a notice that names no commit is seen, a complete one and plain prose are not', () => {
    const line = 'Adapted from shadcn/ui button (https://ui.shadcn.com)'
    expect(hasUnreadableNotice(`/**\n * ${line}, base-nova.\n */`)).toBe(true)
    expect(hasUnreadableNotice(`/**\n * ${line}, registry commit 4f2a9c1.\n */`)).toBe(false)
    expect(hasUnreadableNotice(" * The same anatomy as shadcn/ui's Empty.")).toBe(false)
  })

  test('(f) a new unreadable notice fails, a listed one passes, a completed one is stale', () => {
    const fresh = evaluateProvenance(input({ unreadable: [ROW.file] }))
    expect(fresh.ok).toBe(false)
    expect(fresh.report).toContain(`(f) UNREADABLE NOTICE: ${ROW.file}`)
    expect(
      evaluateProvenance(input({ unreadable: [ROW.file], unreadableAllowed: [ROW.file] })).ok
    ).toBe(true)
    const stale = evaluateProvenance(input({ unreadableAllowed: [ROW.file] }))
    expect(stale.ok).toBe(false)
    expect(stale.report).toContain(`(f) STALE: ${ROW.file}`)
  })

  test('a malformed baseline is refused', () => {
    expect(parseProvenance('{}').problems).toHaveLength(1)
    expect(parseProvenance('[{"file":"a"}]').problems).toHaveLength(1)
  })
})
