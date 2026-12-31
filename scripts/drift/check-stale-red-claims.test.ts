/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Unit tests for the Stale RED Claim Drift check.
 *
 * Every test drives a PURE helper with an inline fixture — no filesystem, no
 * subprocess. `declaredSpecPaths` takes its existence predicate by injection for
 * exactly that reason.
 *
 * The tests that matter most are the NEGATIVE ones. This check's whole design
 * argument is that it recognises present-tense positive claims and never has to
 * interpret a negation, a removal note or a counterfactual. If any of those
 * starts matching, the check has silently become the polarity heuristic that was
 * measured and rejected during its design — and it would then punish accurate
 * prose, which is worse than not existing.
 */

import { describe, expect, test } from 'bun:test'
import {
  commentsOf,
  declaredSpecPaths,
  diffAgainstBaseline,
  hasAnchoredFixme,
  normalizeCommentText,
  positiveFixmeClaims,
} from './check-stale-red-claims'

/** Does this prose make a present-tense claim that a marker exists? */
const claims = (prose: string): boolean =>
  positiveFixmeClaims(normalizeCommentText(prose)).length > 0

// =============================================================================
// hasAnchoredFixme — the difference between 10 files and 68
// =============================================================================

describe('hasAnchoredFixme', () => {
  test('matches a call at the start of a line', () => {
    expect(hasAnchoredFixme("test.fixme('X-001: should x', async () => {})")).toBe(true)
  })

  test('matches a call indented inside a describe block', () => {
    expect(hasAnchoredFixme("describe('g', () => {\n  test.fixme('X-001', () => {})\n})")).toBe(
      true
    )
  })

  test('does NOT match a mention inside a comment', () => {
    // The whole reason the detector is line-anchored: `grep -rl 'test.fixme('`
    // finds 68 spec files where only 10 make the call.
    expect(hasAnchoredFixme('// These are `test.fixme()` until the widget lands.')).toBe(false)
  })

  test('does NOT match a mention mid-line inside a string', () => {
    expect(hasAnchoredFixme("const banner = 'authored as test.fixme() per convention'")).toBe(false)
  })
})

// =============================================================================
// Positive templates — the phrasings this repo authors when it pins a spec
// =============================================================================

describe('positiveFixmeClaims — present-tense claims', () => {
  test.each([
    ['copula, plural', 'These are `test.fixme()`: the schema accepts it but no renderer reads it.'],
    ['copula, singular', 'It is `.fixme()` only because it must land and stay green.'],
    ['copula, quantified', 'Every test here is `test.fixme()` — the binding is not implemented.'],
    ['copula, counted', 'All four are `.fixme()` pending the fix.'],
    ['copula via "authored as"', 'These specs are authored as `test.fixme()` (convention 04).'],
    ['gated', 'Tests are .fixme()-gated so the TDD pipeline picks them up.'],
    ['red-label, parenthetical', 'All RED (`test.fixme`): the routes do not exist yet.'],
    ['red-label, via', "RED via `test.fixme()` (Sovrium's not-yet-implemented convention)."],
    ['banner', 'REGRESSION-2 (@regression, `test.fixme`) — separate from the GREEN sibling.'],
    ['convention', '`test.fixme()` per the Sovrium convention (testing-strategy/04).'],
    ['until', '`.fixme()` until the records read path is dialect-aware for timestamps.'],
  ])('flags %s', (_label, prose) => {
    expect(claims(prose)).toBe(true)
  })

  test('reports which template matched, and a readable span', () => {
    const [found] = positiveFixmeClaims(
      normalizeCommentText('* All RED (`test.fixme`): the sitemap generator does not yet fan out.')
    )
    expect(found?.template).toBe('red-label')
    expect(found?.span).toContain('All RED (test.fixme)')
  })
})

// =============================================================================
// The negative half — accurate prose must never be punished
// =============================================================================

describe('positiveFixmeClaims — prose that must NOT be flagged', () => {
  test.each([
    ['bare negation', 'It RUNS — no `.fixme()`. This block said the opposite until 2026-08-28.'],
    ['emphatic negation', 'These are LIVE regression-guard specs — NOT `.fixme()` TDD specs.'],
    ['counted negation', 'Not planning stubs (there are zero `.fixme` markers).'],
    ['deliberate negation', 'They are deliberately NOT `.fixme()` — the runtime is the only gap.'],
    ['copula with an intervening word', 'These are RED (not `test.fixme()`) and fail today.'],
    ['past copula', 'NOTE: these tests were `test.fixme()` until the binding runtime landed.'],
    ['past passive', 'The `.fixme()` was dropped when both leaks were closed.'],
    ['authoring event', 'Authored RED via `test.fixme()`; now GREEN, each `.fixme` was removed.'],
    ['authoring event, "as"', 'Authored RED as `test.fixme()` per convention, then flipped.'],
    ['counterfactual', 'A `.fixme()` here would hide a real regression.'],
    ['counterfactual step', 'A `.fixme()` step would take REGRESSION-5 down with it.'],
  ])('ignores %s', (_label, prose) => {
    expect(claims(prose)).toBe(false)
  })

  test('a past-tense claim is not rescued by the `test.` prefix', () => {
    // Regression guard. While the marker pattern made `test.` optional, the
    // engine slid past the rejected `test` position and re-matched at the dot,
    // defeating the tense guard entirely. Both spellings must stay silent.
    expect(claims('these tests were test.fixme() until the runtime landed')).toBe(false)
    expect(claims('these tests were .fixme() until the runtime landed')).toBe(false)
  })
})

// =============================================================================
// Comment extraction
// =============================================================================

describe('commentsOf', () => {
  test('reads block, JSDoc and line comments with their start line', () => {
    const source = ['/** header */', '', '// a line comment', 'const x = 1', '/* trailing */'].join(
      '\n'
    )
    const found = commentsOf('f.ts', source)
    expect(found.map((c) => c.line)).toEqual([1, 3, 5])
  })

  test('reads a comment that sits before a closing brace', () => {
    // `forEachChild` skips punctuation tokens and would miss this one; the
    // token walk is the reason the extractor descends through `getChildren`.
    const source = ['function f() {', '  const y = 2', '  // trailing note', '}'].join('\n')
    expect(commentsOf('f.ts', source).map((c) => c.text)).toContain('// trailing note')
  })

  test('does NOT read string literals as prose', () => {
    const source = "const banner = 'All RED (`test.fixme`): pending'"
    expect(commentsOf('f.ts', source)).toHaveLength(0)
  })
})

describe('normalizeCommentText', () => {
  test('strips comment markers, backticks and line wrapping', () => {
    const source = ['/**', ' * These are `test.fixme()`:', ' * not implemented.', ' */'].join('\n')
    expect(normalizeCommentText(source)).toBe('These are test.fixme(): not implemented.')
  })

  test('rejoins a claim split across two lines', () => {
    // The claim that motivated the whole check spans a line break; a per-line
    // scan would never see it.
    const source = ['// Two RED (`.fixme()`) groups, each with its own', '// `.fixme()` sibling.']
    expect(claims(normalizeCommentText(source.join('\n')))).toBe(true)
  })
})

// =============================================================================
// The docs-side join
// =============================================================================

/** Stand-in for the on-disk check; one path is deliberately absent. */
const exists = (path: string): boolean => path !== 'specs/gone/removed.spec.ts'

describe('declaredSpecPaths', () => {
  test('returns the single spec a user story links', () => {
    const md = '> **E2E Specs**: `specs/admin/config/env.spec.ts`'
    expect(declaredSpecPaths(md, exists)).toEqual(['specs/admin/config/env.spec.ts'])
  })

  test('deduplicates repeated mentions of the same path', () => {
    const md = 'See specs/a/b.spec.ts. Also specs/a/b.spec.ts for the regression.'
    expect(declaredSpecPaths(md, exists)).toEqual(['specs/a/b.spec.ts'])
  })

  test('returns several paths so the caller can refuse the join', () => {
    // A story naming more than one spec cannot bind its claim to a file. The
    // caller drops it rather than guessing; this is why the arity is returned.
    const md = 'specs/a/b.spec.ts and specs/c/d.spec.ts'
    expect(declaredSpecPaths(md, exists)).toHaveLength(2)
  })

  test('drops a path that no longer exists', () => {
    expect(declaredSpecPaths('specs/gone/removed.spec.ts', exists)).toEqual([])
  })
})

// =============================================================================
// The backlog ratchet
// =============================================================================

describe('diffAgainstBaseline', () => {
  const baseline = { 'specs/a.spec.ts': { claims: 2 }, 'specs/b.spec.ts': { claims: 1 } }

  test('an unchanged tree is clean', () => {
    const diff = diffAgainstBaseline(
      new Map([
        ['specs/a.spec.ts', 2],
        ['specs/b.spec.ts', 1],
      ]),
      baseline
    )
    expect(diff).toEqual({ added: [], grown: [], stale: [] })
  })

  test('a newly offending file is reported as added', () => {
    const diff = diffAgainstBaseline(
      new Map([
        ['specs/a.spec.ts', 2],
        ['specs/b.spec.ts', 1],
        ['specs/new.spec.ts', 1],
      ]),
      baseline
    )
    expect(diff.added).toEqual(['specs/new.spec.ts'])
  })

  test('a file that grows past its frozen count is reported', () => {
    const diff = diffAgainstBaseline(
      new Map([
        ['specs/a.spec.ts', 3],
        ['specs/b.spec.ts', 1],
      ]),
      baseline
    )
    expect(diff.grown).toEqual([{ file: 'specs/a.spec.ts', was: 2, now: 3 }])
  })

  test('a file that SHRINKS is not reported — draining the backlog is the goal', () => {
    const diff = diffAgainstBaseline(
      new Map([
        ['specs/a.spec.ts', 1],
        ['specs/b.spec.ts', 1],
      ]),
      baseline
    )
    expect(diff).toEqual({ added: [], grown: [], stale: [] })
  })

  test('a baseline entry with no findings left is reported as stale', () => {
    // The ratchet. Without it the frozen slot stays open and the same file can
    // silently re-offend later without failing anything.
    const diff = diffAgainstBaseline(new Map([['specs/a.spec.ts', 2]]), baseline)
    expect(diff.stale).toEqual(['specs/b.spec.ts'])
  })
})
