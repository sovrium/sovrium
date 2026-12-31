/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { listSpecCorpus } from '../lib/e2e-selection'
import { REAL_TREE_TEST_TIMEOUT_MS } from '../lib/real-tree-test-budget'
import { findCoverageGaps, runSpecMappingCoverage } from './check-spec-mapping-coverage'

const corpus = listSpecCorpus()
const allExist = () => true

describe('Spec Mapping Coverage', () => {
  // The real-tree walk takes ~1–2 s idle and measured 6.9 s while an E2E run
  // shared the machine, so Bun's 5 s default failed it on LOAD, not on a gap.
  // The limit is a hang detector, not a performance budget: the shared
  // real-tree budget leaves the assertion exactly as strict and only stops a
  // busy machine reading as red.
  test(
    'passes on the real tree',
    () => {
      const outcome = runSpecMappingCoverage()
      expect(outcome.report).toBe('')
      expect(outcome.ok).toBe(true)
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )

  test('a file in a directory no rule names is a finding', () => {
    const findings = findCoverageGaps(['src/infrastructure/zz-new-area/thing.ts'], corpus, allExist)
    expect(findings.map((f) => [f.kind, f.path])).toContainEqual([
      'unmapped',
      'src/infrastructure/zz-new-area/thing.ts',
    ])
  })

  test('a mapped file and a core file are not findings', () => {
    const findings = findCoverageGaps(
      ['src/presentation/render/page/x.ts', 'src/infrastructure/database/x.ts'],
      corpus,
      allExist
    ).filter((f) => f.kind === 'unmapped')
    expect(findings).toEqual([])
  })

  test('a core path that matches no runtime file is a dead declaration', () => {
    // An empty runtime tree leaves every CORE_PATHS entry matching nothing.
    const dead = findCoverageGaps([], corpus, allExist).filter((f) => f.kind === 'dead-declaration')
    expect(dead.length).toBeGreaterThan(0)
    expect(dead.map((f) => f.path)).toContain('src/infrastructure/database/')
  })

  test('a narrower-than-core entry that matches no runtime file is a dead declaration', () => {
    const dead = findCoverageGaps([], corpus, allExist).filter((f) => f.kind === 'dead-declaration')
    expect(dead.map((f) => f.path)).toContain(
      'src/application/ports/services/image-variant-cache.ts'
    )
  })

  test('a harness path that does not exist is a dead declaration', () => {
    const dead = findCoverageGaps([], corpus, (p) => p !== 'bunfig.toml').filter(
      (f) => f.kind === 'dead-declaration' && f.path === 'bunfig.toml'
    )
    expect(dead).toHaveLength(1)
  })
})
