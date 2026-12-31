/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * User Story → Docs Coverage.
 *
 * The assertions are about the three severities and the ratchet, because those
 * are the decisions: what fails today, what is merely counted, and what may
 * never go backwards. The numbers themselves are deliberately asserted as
 * FLOORS rather than as equalities — the corpus grows, and a test
 * pinned to today's count is a test edited on every commit until someone edits
 * it without reading it.
 */

import { describe, expect, test } from 'bun:test'
import { REPO_ROOT } from '../lib/drift/walk'
import {
  MIN_STORIES_WALKED,
  PLATFORM_STORY_ROOTS,
  analyseStoryCoverage,
  citedRegression,
  documentedCell,
  formatStoryCoverageCensus,
  readCitations,
  readPlatformStories,
  readStoryCoverageBaseline,
} from './docs-coverage'

const coverage = analyseStoryCoverage(REPO_ROOT)

describe('the denominator', () => {
  test('walks the PLATFORM persona folders and nothing else', () => {
    // A story about one particular app is not about the platform the binary
    // ships, so it is out of the contract.
    expect([...PLATFORM_STORY_ROOTS]).toEqual([
      'docs/user-stories/as-developer',
      'docs/user-stories/as-end-user',
      'docs/user-stories/as-business-admin',
      'docs/user-stories/as-business-owner',
    ])
    expect(
      readPlatformStories(REPO_ROOT).filter((story) => story.file.includes('business-apps'))
    ).toEqual([])
  })

  test('clears its own floor, by a margin', () => {
    // The floor exists for a renamed role folder: the walk returns nothing,
    // every story leaves the denominator, and "0 uncited" reads as complete.
    expect(coverage.walked).toBeGreaterThan(MIN_STORIES_WALKED)
  })

  test('a story whose every criterion is a placeholder is NOT implemented', () => {
    // The manual must not be required to describe behaviour that does not
    // exist yet. Measured rather than assumed: a few such stories exist.
    expect(coverage.implemented).toBeLessThan(coverage.walked)
    expect(coverage.fixmeOnly).toBe(coverage.walked - coverage.implemented)
  })
})

describe('the two ERROR classes', () => {
  test('no citation names an unknown story today', () => {
    // An id no heading defines renders a Behaviour block from nothing.
    expect(coverage.issues.filter((issue) => issue.code === 'UNKNOWN_STORY')).toEqual([])
  })

  test('no story is cited by two articles today', () => {
    // A duplicate publishes one story's criteria twice and makes the
    // denominator count it once — the coverage number then overstates itself.
    expect(coverage.issues.filter((issue) => issue.code === 'DUPLICATE_CITATION')).toEqual([])
  })

  test('every citation resolves, and there are enough of them to mean something', () => {
    const citations = readCitations()
    expect(citations.length).toBeGreaterThan(10)
    expect(new Set(citations.map((citation) => citation.id)).size).toBe(citations.length)
  })
})

describe('the ratchet', () => {
  test('the committed baseline is at or under today, never above', () => {
    // Above would mean the baseline was frozen from a tree that had more
    // coverage than this one — a regression nobody noticed, frozen in.
    const baseline = readStoryCoverageBaseline(REPO_ROOT)
    expect(baseline).toBeDefined()
    expect(baseline?.cited).toBeLessThanOrEqual(coverage.cited)
  })

  test('a DROP is an error, whatever the shortfall is', () => {
    // The shortfall is ratcheted and does not gate; going BACKWARDS does. The
    // two are different claims and only one of them has a backlog to drain.
    const dropped = citedRegression(coverage, {
      cited: coverage.cited + 1,
      implemented: coverage.implemented,
      note: '',
    })
    expect(dropped?.severity).toBe('error')
    expect(dropped?.message).toContain('BACKWARDS')
  })

  test('standing still is NOT a finding', () => {
    expect(
      citedRegression(coverage, {
        cited: coverage.cited,
        implemented: coverage.implemented,
        note: '',
      })
    ).toBeUndefined()
  })

  test('the shortfall is a SUGGESTION, so `--strict` stays reachable', () => {
    // An advisory that cannot be
    // drained today must not gate a finish-line flag, or `check:all` becomes
    // unreachable rather than strict.
    const shortfall = coverage.issues.filter((issue) => issue.code === 'UNCITED_STORY')
    expect(shortfall.every((issue) => issue.severity === 'suggestion')).toBe(true)
  })

  test('the FEATURES.md transitive check runs and reports at the same severity', () => {
    const rows = coverage.issues.filter((issue) => issue.code === 'UNCITED_COVERED_ROW')
    expect(rows.every((issue) => issue.severity === 'suggestion')).toBe(true)
  })
})

describe('the census and the column', () => {
  test('the census names every number a reader needs to act', () => {
    const line = formatStoryCoverageCensus(coverage, readStoryCoverageBaseline(REPO_ROOT))
    expect(line).toContain('walked')
    expect(line).toContain('implemented')
    expect(line).toContain('cited')
    expect(line).toContain('uncited')
    expect(line).toContain('ratchet floor')
  })

  test('the Documented cell counts cited AUTHORED stories', () => {
    const cited = [...coverage.citedIds]
    expect(cited.length).toBeGreaterThan(0)
    expect(documentedCell(coverage, [cited[0] as string, 'US-DEFINITELY-NOT-A-STORY'])).toBe('1/2')
  })

  test('a domain with no authored story prints an em dash, not `0/0`', () => {
    // `0/0` reads as a failure to document; the dash reads as nothing to
    // document, which is what it is.
    expect(documentedCell(coverage, [])).toBe('—')
  })
})
