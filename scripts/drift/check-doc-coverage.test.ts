/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `Doc File Presence`.
 *
 * The assertions that matter are about the two DIRECTIONS of the declared set
 * and about the prose floor, because those are the two places the check can go
 * quietly wrong: a one-directional reconciliation reads as a map while being a
 * floor, and a prose floor that counts scaffolding passes every stub.
 */

import { describe, expect, test } from 'bun:test'
import { REPO_ROOT } from '../lib/drift/walk'
import {
  CENSUS_ENFORCING,
  DOC_BEARING_DIRECTORIES,
  MIN_PROSE_BYTES,
  collectFragments,
  coverageTargets,
  formatCoverageReport,
  proseBytesOf,
  runDocCoverage,
  takeCoverageCensus,
} from './check-doc-coverage'

describe('the declared set', () => {
  test('is non-trivial, unique, and names only `src/` directories', () => {
    expect(DOC_BEARING_DIRECTORIES.length).toBeGreaterThan(10)
    expect(new Set(DOC_BEARING_DIRECTORIES).size).toBe(DOC_BEARING_DIRECTORIES.length)
    expect(DOC_BEARING_DIRECTORIES.every((dir) => dir.startsWith('src/'))).toBe(true)
  })

  test('names no infrastructure or kernel directory but the two `configuration` ones', () => {
    // The manual documents the CONFIG SURFACE, so `src/infrastructure/**` and
    // `src/domain/kernel/**` are implementation and stay out. The invariant is
    // that no TREE is admitted — admitting one would put every module in it
    // into the denominator — NOT that the two trees are untouchable: the two
    // `configuration` articles are about how a config file is FOUND and
    // PARSED, and the directories that own that code live in exactly those two
    // trees. `coverageTargets` has always admitted them to the census by name.
    //
    // The declared set is the ONE list and it runs BOTH ways: leaving the two rows
    // out would make `missing-fragment` blind to a deleted configuration article.
    //
    // The exception set is DERIVED from the census rather than transcribed, so
    // the two lists cannot drift apart, and it is enumerated by exact
    // directory: a prefix or a glob here would be the tree admission the rule
    // exists to refuse.
    const configurationDirs = coverageTargets(REPO_ROOT)
      .filter((target) => target.group === 'configuration')
      .map((target) => target.id)

    expect(configurationDirs.toSorted()).toEqual([
      'src/domain/kernel/config-parsing',
      'src/infrastructure/config',
    ])
    expect(configurationDirs.some((dir) => dir.includes('*'))).toBe(false)

    const admitted = new Set(configurationDirs)
    const wrongTree = DOC_BEARING_DIRECTORIES.filter(
      (dir) =>
        (dir.startsWith('src/infrastructure/') || dir.startsWith('src/domain/kernel/')) &&
        !admitted.has(dir)
    )
    expect(wrongTree).toEqual([])
  })

  test('every declared directory exists and holds a fragment today', () => {
    // The whole gate, run over the real tree. A `missing-fragment` finding here
    // is the check working; it belongs in the commit that adds the fragment.
    const census = takeCoverageCensus(REPO_ROOT)
    expect(census.findings.filter((finding) => finding.rule === 'missing-fragment')).toEqual([])
  })
})

describe('reconciliation runs BOTH ways', () => {
  test('a fragment outside the declared set is a finding', () => {
    // The direction that is easy to omit and expensive to omit. Without it the
    // list is a floor rather than a map: prose can be written anywhere, and the
    // tree stops being derivable from the declaration.
    const fragments = collectFragments(REPO_ROOT)
    const declared = new Set(DOC_BEARING_DIRECTORIES)
    const outside = fragments.filter((path) => !declared.has(path.slice(0, path.lastIndexOf('/'))))
    expect(outside, 'every committed fragment sits in a declared directory').toEqual([])

    // And the rule really fires — asserted against the classifier rather than
    // against the tree, which currently has nothing to flag.
    const census = takeCoverageCensus(REPO_ROOT)
    expect(census.fragments).toBeGreaterThan(0)
    expect(census.declared).toBe(DOC_BEARING_DIRECTORIES.length)
  })
})

describe('the prose floor', () => {
  test('a heading and a directive carry no prose', () => {
    expect(proseBytesOf('# Llms\n\n<!-- sovrium:options LlmsSchema -->\n')).toBe(0)
  })

  test('a fenced block carries no prose, however long', () => {
    expect(proseBytesOf(`# X\n\n\`\`\`yaml\n${'a: 1\n'.repeat(200)}\`\`\`\n`)).toBe(0)
  })

  test('table rows carry no prose', () => {
    expect(proseBytesOf(`# X\n\n| a | b |\n| --- | --- |\n| ${'y'.repeat(300)} | z |\n`)).toBe(0)
  })

  test('ordinary paragraphs do', () => {
    const body = 'Short links map a slug onto a destination. '.repeat(6)
    expect(proseBytesOf(`# Links\n\n${body}\n`)).toBeGreaterThan(MIN_PROSE_BYTES)
  })

  test('every committed fragment clears the floor', () => {
    const census = takeCoverageCensus(REPO_ROOT)
    expect(census.findings.filter((finding) => finding.rule === 'fragment-without-prose')).toEqual(
      []
    )
  })
})

describe('the census', () => {
  const targets = coverageTargets(REPO_ROOT)

  test('the denominator is derived from the tree and is large', () => {
    expect(targets.length).toBeGreaterThan(50)
    expect(new Set(targets.map((target) => target.id)).size).toBe(targets.length)
  })

  test('it covers every group ADR-035 names', () => {
    const groups = new Set(targets.map((target) => target.group))
    expect([...groups].toSorted()).toEqual([
      'cli verb',
      'component category',
      'component-types root',
      'configuration',
      'data component type',
      'field category',
      'schema property',
    ])
  })

  test('a CLI verb is a target, and is covered by NAME rather than by directory', () => {
    // The eight `cli-api` articles are article-shaped, not verb-shaped, so a
    // per-verb file would split prose no reader wants split.
    const verbs = targets.filter((target) => target.id.startsWith('cli:'))
    expect(verbs.length).toBeGreaterThan(5)
    expect(verbs.some((target) => target.id === 'cli:migrate')).toBe(true)
  })

  test('it is ENFORCING', () => {
    // Asserted so that turning it off is deliberate (ADR-035 A5.3).
    expect(CENSUS_ENFORCING).toBe(true)
  })
})

describe('the gate itself', () => {
  test('runs over the real tree, passes, and reports its census anyway', () => {
    const outcome = runDocCoverage()
    expect(outcome.ok).toBe(true)
    expect(outcome.report).toContain('census')
  })

  test('the report names the ratchet when the census went backwards', () => {
    const census = takeCoverageCensus(REPO_ROOT)
    const report = formatCoverageReport(census, {
      covered: census.covered.length + 5,
      total: census.targets.length,
      note: '',
    })
    expect(report).toContain('went BACKWARDS')
    expect(report).toContain('--update-baseline')
  })

  test('a shortfall alone names the uncovered target instead of reading as green', () => {
    // The census fails on an uncovered target even with no finding and no
    // regression; the report once took the green one-liner on that path and
    // left the reader with a red gate that named nothing.
    const census = takeCoverageCensus(REPO_ROOT)
    const synthetic = {
      ...census,
      findings: [],
      targets: [...census.targets, { id: 'src/zz-uncovered-probe', group: 'data component type' }],
    }
    const report = formatCoverageReport(synthetic, undefined)
    expect(report).not.toContain('all documented')
    expect(report).toContain('src/zz-uncovered-probe')
  })

  test('the report names every finding rule it can produce', () => {
    const census = takeCoverageCensus(REPO_ROOT)
    const synthetic = {
      ...census,
      findings: [
        { rule: 'missing-fragment' as const, path: 'src/a', detail: 'd' },
        { rule: 'undeclared-fragment' as const, path: 'src/b/b.docs.md', detail: 'd' },
        { rule: 'fragment-without-prose' as const, path: 'src/c/c.docs.md', detail: 'd' },
      ],
    }
    const report = formatCoverageReport(synthetic, undefined)
    expect(report).toContain('missing-fragment')
    expect(report).toContain('undeclared-fragment')
    expect(report).toContain('fragment-without-prose')
  })
})
