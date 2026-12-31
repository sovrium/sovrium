/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What keeps the scorecard honest.
 *
 * The scorecard's characteristic failure is a triumphant zero: a neighbour's
 * detector changes shape, this file counts nothing, and every row reads `0 / 0`
 * — which renders identically to a clean tree. The in-file canary catches that
 * on every run; these tests cover the two things around it.
 *
 * The `unscored` assertion is the one worth reading twice. Adding a rule to
 * `check-layout.ts` without adding its row here would leave findings nobody
 * counts — silently, since the table would simply be shorter. So an unscored
 * rule THROWS rather than being skipped.
 *
 * Rows are emitted PER ROOT, from `RULE_ROOTS`. A finding in a tree its rule
 * does not declare throws for the same reason an unscored rule does: it would be
 * counted into a section nobody reads.
 */

import { describe, expect, setDefaultTimeout, test } from 'bun:test'
import { ALL_RULES, RULE_ROOTS } from '../../eslint/layout'
import { REAL_TREE_TEST_TIMEOUT_MS } from '../lib/real-tree-test-budget'
import { collectEntries, collectFindings } from './check-layout'
import {
  buildScorecard,
  formatScorecard,
  gatesStrict,
  runLayoutScorecard,
} from './check-layout-scorecard'

// Walks the REAL repository tree (not a fixture), so its cost scales with the
// tree and with machine load: green alone in 1-3 s, but past Bun's 5 s default
// in a full unit run under load. `setDefaultTimeout` is FILE-scoped (it does
// not leak into the next file of the same `bun test` process), so the rest of
// the suite keeps 5 s.
setDefaultTimeout(REAL_TREE_TEST_TIMEOUT_MS)

describe('building the table', () => {
  test('one row per rule PER ROOT, plus the documentation row', () => {
    const rows = buildScorecard([], 0)
    const expected = ALL_RULES.reduce((total, rule) => total + (RULE_ROOTS[rule] ?? []).length, 0)
    expect(rows).toHaveLength(expected + 1)
    expect(rows.at(-1)?.heldBy).toBe('Path Reference Drift')
  })

  test('every rule is scored in every tree it can report on', () => {
    // The inverse of the `unscored` throw below: that one catches a rule with no
    // row at all, this catches a rule scored in one tree and invisible in the
    // other.
    const rows = buildScorecard([], 0)
    const missing = ALL_RULES.flatMap((rule) =>
      (RULE_ROOTS[rule] ?? [])
        .filter(
          (root) => !rows.some((row) => row.section === root && row.heldBy.endsWith(` ${rule}`))
        )
        .map((root) => `${rule} in ${root}/`)
    )
    expect(missing).toEqual([])
  })

  test('every target is zero', () => {
    // A target other than zero is a tolerance, and a tolerance belongs in the
    // rulebook as a pinned exception rather than in a scorecard.
    expect(buildScorecard([], 0).filter((row) => row.target !== 0)).toEqual([])
  })

  test('counts findings per rule AND per tree', () => {
    // Two `banned-dir-name` findings in different trees, and the whole point of
    // this shape is that they land in different rows. A table that summed them
    // into one row would make the `src/` section unreadable.
    const rows = buildScorecard(
      [
        { rule: 'banned-dir-name', path: 'src/domain/utils/a.ts', detail: '' },
        { rule: 'banned-dir-name', path: 'src/domain/utils/b.ts', detail: '' },
        { rule: 'banned-dir-name', path: 'scripts/dev/shared/c.ts', detail: '' },
        { rule: 'singleton-dir', path: 'src/infrastructure/thing', detail: '' },
      ],
      7
    )
    const at = (rule: string, section: string): number | undefined =>
      rows.find((row) => row.heldBy.endsWith(` ${rule}`) && row.section === section)?.live
    expect(at('banned-dir-name', 'src')).toBe(2)
    expect(at('banned-dir-name', 'scripts')).toBe(1)
    expect(at('singleton-dir', 'src')).toBe(1)
    expect(rows.at(-1)?.live).toBe(7)
  })

  test('a rule with no row THROWS rather than going unscored', () => {
    expect(() =>
      buildScorecard([{ rule: 'a-rule-nobody-added-a-row-for', path: 'src/a.ts', detail: '' }], 0)
    ).toThrow(/no row scores/)
  })

  test('a finding in a tree its rule does not declare THROWS', () => {
    // `unknown-slug` is `src`-only in RULE_ROOTS. A `scripts/` finding for it
    // would have nowhere honest to go, so it fails loudly instead of being
    // filed under a section that does not score it.
    expect(() =>
      buildScorecard([{ rule: 'unknown-slug', path: 'scripts/dev/thing.ts', detail: '' }], 0)
    ).toThrow(/does not declare/)
  })
})

describe('rendering', () => {
  test('separates the two trees and the documentation row', () => {
    const table = formatScorecard(buildScorecard([], 0))
    expect(table).toContain('  src/')
    expect(table).toContain('  scripts/')
    expect(table).toContain('  documentation')
  })

  test('reports how many rows are at target', () => {
    const rows = buildScorecard(
      [{ rule: 'banned-dir-name', path: 'src/domain/utils/a.ts', detail: '' }],
      0
    )
    expect(formatScorecard(rows)).toContain(`${rows.length - 1} of ${rows.length} row(s) at target`)
  })

  test('every section says it is gated, now that every section is', () => {
    // An assertion on the HEADER: the line is what tells a reader in one glance
    // whether a row above target just failed their build, and a header that
    // silently stopped printing would be indistinguishable from a passing one.
    const table = formatScorecard(buildScorecard([], 0))
    expect(table).toContain('src/  (GATED by --strict')
    expect(table).toContain('scripts/  (GATED by --strict')
    expect(table).toContain('documentation  (GATED by --strict')
    expect(table).not.toContain('report-only')
  })

  test('never opens with a failure mark', () => {
    // T8's glyph set is closed at `✓ ⚠ →`; severity is the word and the stream.
    expect(formatScorecard(buildScorecard([], 0)).startsWith('✗')).toBe(false)
  })
})

describe('the gate itself', () => {
  test("scores the gate's OWN finding set, detector for detector", () => {
    // A scorecard assembling its own list could leave a detector out, and its rows
    // would read `0 / 0`, which renders identically to rows at target. A canary probes the CLASSIFIER and
    // cannot see a missing detector, so the assembly has to be asserted here.
    const rows = buildScorecard(collectFindings(collectEntries()), 0)
    const scriptRows = rows.filter((row) => row.section === 'scripts')
    const kitRows = scriptRows.filter((row) =>
      [
        'scripts-root-ts',
        'lib-has-main',
        'registered-check-without-test',
        'orchestrator-not-on-steps',
      ].some((rule) => row.heldBy.endsWith(` ${rule}`))
    )
    expect(kitRows).toHaveLength(4)
    expect(scriptRows.some((row) => row.live > 0)).toBe(true)
  })

  test('is report-only by default over the real tree', () => {
    const outcome = runLayoutScorecard()
    expect(outcome.ok).toBe(true)
    expect(outcome.report).toContain('Layout Scorecard')
  })

  test('--strict gates EVERY section, and every off-target row carries an owner', () => {
    // Every section gates. The property worth asserting is the one that makes a
    // failing `--strict` readable instead of demoralising: each
    // row still above target is named in `DEFERRED` or in the `SRC_DEFERRED`
    // table, with who closes it. A row that fails with no owner is the thing
    // this test exists to catch.
    const rows = buildScorecard(collectFindings(collectEntries()), 0)
    const off = rows.filter(gatesStrict)

    expect(off.every((row) => ['src', 'scripts', 'documentation'].includes(row.section))).toBe(true)
    for (const row of off) {
      expect(row.deferredTo ?? '').not.toBe('')
    }
  })
})
