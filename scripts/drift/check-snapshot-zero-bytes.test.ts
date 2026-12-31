/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { runCanaries } from '../lib/drift/canaries'
import {
  SNAPSHOT_CANARIES,
  evaluateSnapshotZeroBytes,
  isBaselinePath,
  isZeroByteBaseline,
} from './check-snapshot-zero-bytes'

const PNG = 'specs/pages/__snapshots__/hero.spec.ts-snapshots/hero-chromium-linux.png'
const ARIA = 'specs/admin/__snapshots__/nav.spec.ts-snapshots/sidebar-chromium-linux.aria.yml'

describe('isBaselinePath', () => {
  test('screenshot and ARIA baselines are both in scope', () => {
    expect(isBaselinePath(PNG)).toBe(true)
    expect(isBaselinePath(ARIA)).toBe(true)
  })

  test('a spec file, a fixture and a non-specs __snapshots__ are not', () => {
    expect(isBaselinePath('specs/pages/hero.spec.ts')).toBe(false)
    expect(isBaselinePath('specs/fixtures/server.ts')).toBe(false)
    expect(isBaselinePath('src/__snapshots__/x.snap')).toBe(false)
  })
})

describe('isZeroByteBaseline', () => {
  test('an empty baseline is flagged, a non-empty one is not', () => {
    expect(isZeroByteBaseline({ path: PNG, bytes: 0 })).toBe(true)
    expect(isZeroByteBaseline({ path: PNG, bytes: 1 })).toBe(false)
  })
})

describe('evaluateSnapshotZeroBytes', () => {
  test('an empty corpus ABSTAINS and passes, saying so', () => {
    const outcome = evaluateSnapshotZeroBytes([{ path: 'specs/pages/hero.spec.ts', bytes: 900 }])
    expect(outcome.ok).toBe(true)
    expect(outcome.report).toContain('ABSTAINING')
  })

  test('a healthy set passes with its count', () => {
    const outcome = evaluateSnapshotZeroBytes([
      { path: PNG, bytes: 10 },
      { path: ARIA, bytes: 20 },
    ])
    expect(outcome).toEqual({
      ok: true,
      report: 'Snapshot Zero Bytes: 2 baseline(s), none empty.',
    })
  })

  test('one empty baseline fails and names it with the remediation', () => {
    const outcome = evaluateSnapshotZeroBytes([
      { path: PNG, bytes: 10 },
      { path: ARIA, bytes: 0 },
    ])
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain('1 of 2 baseline(s) are EMPTY')
    expect(outcome.report).toContain(ARIA)
    expect(outcome.report).toContain('update-snapshots.yml')
  })
})

describe('canaries', () => {
  test('the shipped set discriminates in both directions and passes', () => {
    expect(SNAPSHOT_CANARIES.some((c) => c.expect === 'flag')).toBe(true)
    expect(SNAPSHOT_CANARIES.some((c) => c.expect === 'silent')).toBe(true)
    expect(() =>
      runCanaries('check-snapshot-zero-bytes', SNAPSHOT_CANARIES, isZeroByteBaseline)
    ).not.toThrow()
  })

  test('a predicate that flags everything trips a silent canary', () => {
    expect(() => runCanaries('check-snapshot-zero-bytes', SNAPSHOT_CANARIES, () => true)).toThrow(
      /canary FAILED/
    )
  })
})
