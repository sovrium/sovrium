/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What this file asserts that the in-file canaries structurally cannot.
 *
 * The six canaries run on every invocation and prove the detector still
 * discriminates. They cannot prove anything about the SET itself (a set that
 * has drifted to one direction still passes), about the READER (`readConfig`
 * runs once, against the real config, outside the canary path), or about the
 * REAL tree — which is the assertion that matters most here, because a green
 * report is indistinguishable from a check that never looked.
 */

import { describe, expect, test } from 'bun:test'
import { REAL_TREE_TEST_TIMEOUT_MS } from '../lib/real-tree-test-budget'
import {
  CANARIES,
  ENFORCING_RULES,
  classify,
  computeClaims,
  detectLiveness,
  enforcingFindings,
  formatReport,
  readConfig,
  readGoverned,
  runBoundaryLiveness,
  type LivenessInput,
} from './check-boundary-liveness'

const input = (over: Partial<LivenessInput> = {}): LivenessInput => ({
  elements: [{ type: 'live', pattern: 'src/live/**/*' }],
  references: [{ type: 'live', side: 'from' }],
  governed: ['src/live/thing.ts'],
  existingPaths: new Set(['src/live/thing.ts']),
  pins: [{ path: 'src/live/thing.ts', reason: 'the probe' }],
  ...over,
})

describe('1. the canary set', () => {
  test('carries both directions', () => {
    // A set that only ever expects a finding cannot detect a classifier that
    // flags EVERYTHING, which is the other way a check stops discriminating.
    expect(CANARIES.some((canary) => canary.expect === 'silent')).toBe(true)
    expect(CANARIES.some((canary) => canary.expect === 'flag')).toBe(true)
    expect(CANARIES.length).toBeGreaterThanOrEqual(5)
  })

  test('every probe reaches the verdict it declares', () => {
    for (const canary of CANARIES) {
      expect(classify(canary.input)).toBe(canary.expect === 'flag')
    }
  })

  test('covers every ENFORCING rule id', () => {
    // A rule with no canary is a rule whose detector can die silently.
    const covered = new Set(
      CANARIES.filter((canary) => canary.expect === 'flag').flatMap((canary) =>
        enforcingFindings(detectLiveness(canary.input)).map((finding) => finding.rule)
      )
    )
    for (const rule of ENFORCING_RULES) expect([...covered]).toContain(rule)
  })
})

describe('2. first-match-wins claiming', () => {
  test('a later pattern claims nothing an earlier one already took', () => {
    const claims = computeClaims(
      input({
        elements: [
          { type: 'catch-all', pattern: 'src/**/*' },
          { type: 'specific', pattern: 'src/live/**/*' },
        ],
      })
    )
    expect(claims.claimed).toEqual([1, 0])
    expect(claims.matched).toEqual([1, 1])
    expect(claims.shadowedBy[1]).toBe('catch-all')
  })

  test('an unclaimed file inflates neither the claim census nor the multi-type count', () => {
    // The multi-type figure is published as "by design"; folding an
    // `(unclaimed)` pseudo-type into it would fill that figure with exactly the
    // files the gate reports as a problem.
    const claims = computeClaims(input({ governed: ['src/live/thing.ts', 'src/orphan/thing.ts'] }))
    expect(claims.unclaimed).toEqual(['src/orphan/thing.ts'])
    expect(claims.depth2.get('src/orphan')).toBeUndefined()
  })
})

describe('3. the enforcing / report-only split', () => {
  test('an unclaimed file is reported AND fails the gate', () => {
    // The rule enforces, beside `boundaries/no-unknown-files`. Flipping it back
    // means the ratchet has been released, not that the test was wrong.
    const findings = detectLiveness(input({ governed: ['src/live/a.ts', 'src/orphan/b.ts'] }))
    expect(findings.map((finding) => finding.rule)).toContain('depth2-dir-unclaimed')
    expect(enforcingFindings(findings)).toHaveLength(1)
  })

  test('a rule naming a ghost type fails, on the side it was named', () => {
    const findings = detectLiveness(
      input({
        references: [
          { type: 'live', side: 'from' },
          { type: 'ghost', side: 'to' },
        ],
      })
    )
    const ghost = findings.find((finding) => finding.subject === 'ghost')
    expect(ghost?.rule).toBe('rule-names-undeclared-type')
    expect(ghost?.detail).toContain('`to` side')
  })

  test('one ghost type named twice is reported once per side, not once per mention', () => {
    const findings = detectLiveness(
      input({
        references: [
          { type: 'live', side: 'from' },
          { type: 'ghost', side: 'to' },
          { type: 'ghost', side: 'to' },
        ],
      })
    )
    expect(findings.filter((finding) => finding.subject === 'ghost')).toHaveLength(1)
  })

  test('a target pin is not asserted to exist — that is layout.test.ts’s ratchet', () => {
    // `runBoundaryLiveness` filters PINNED to `status: 'current'`, so a row for
    // a file that does not exist yet cannot fail here. Asserted through the
    // real run rather than by re-filtering, because the filter IS the
    // behaviour.
    expect(runBoundaryLiveness().ok).toBe(true)
  })
})

describe('4. the real configuration', () => {
  const config = readConfig()

  test('reads a config, not an empty object', () => {
    // The floors say this in the gate; saying it here too is what makes a
    // failing floor readable as "the import broke" rather than "the tree did".
    expect(config.elements.length).toBeGreaterThan(50)
    expect(config.references.length).toBeGreaterThan(200)
    expect(config.ignore.length).toBeGreaterThan(0)
  })

  test('the governed corpus excludes tests', () => {
    const governed = readGoverned(config.ignore)
    expect(governed.length).toBeGreaterThan(2000)
    expect(governed.filter((path) => path.endsWith('.test.ts'))).toHaveLength(0)
    expect(governed.filter((path) => path.endsWith('.test.tsx'))).toHaveLength(0)
  })

  test(
    'is GREEN — every pattern live, every named type declared, every pin real',
    () => {
      // Every element pattern of the real config matches at least one file.
      const outcome = runBoundaryLiveness()
      expect(outcome.ok).toBe(true)
      expect(outcome.report).toContain('Every boundary pattern is live')
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )

  test('no element type is declared twice with the same pattern', () => {
    // Two patterns may share a TYPE (`domain-model-shared` legitimately does),
    // but the same pattern twice is a copy-paste that makes the second copy
    // permanently shadowed.
    const patterns = config.elements.map((element) => element.pattern)
    expect(new Set(patterns).size).toBe(patterns.length)
  })
})

describe('5. the report', () => {
  test('names the fix command when something is dead', () => {
    const bad = input({ elements: [{ type: 'dead', pattern: 'src/gone/**/*' }], references: [] })
    const report = formatReport(detectLiveness(bad), bad, computeClaims(bad), false)
    expect(report).toContain('dead reference(s)')
    expect(report).toContain('bun run scripts/drift/check-boundary-liveness.ts --table')
  })

  test('--table prints a row per pattern and per depth-2 directory', () => {
    const clean = input()
    const report = formatReport(detectLiveness(clean), clean, computeClaims(clean), true)
    expect(report).toContain('src/live/**/*')
    expect(report).toContain('depth-2 directory')
  })
})
