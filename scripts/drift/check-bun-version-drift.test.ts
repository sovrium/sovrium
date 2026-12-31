/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Unit tests for the Bun Version Drift check.
 *
 * Every extractor test drives a PURE function with an inline string fixture —
 * no filesystem, no subprocess. The filesystem shell is exercised by one
 * integration test at the bottom.
 *
 * The tests that matter most are the anti-silent-pass ones. This check's whole
 * value is that it goes RED when a declaration diverges, so the fixtures
 * deliberately include the shapes that make a loose regex read as green:
 * a MISSING anchor, a version declared TWICE, a second table whose first cell
 * is also `| **Bun** |` but whose second cell is a URL, and version strings
 * that are not exact triples (`1.4`, `latest`, `^1.4.0`).
 */

import { describe, expect, test } from 'bun:test'
import {
  collectBunVersionReadings,
  evaluateBunVersionDrift,
  extractAgentsMdRuntimeVersion,
  extractAgentsMdTableVersion,
  extractPackageManagerVersion,
  sliceSection,
  type Reading,
} from './check-bun-version-drift'

// =============================================================================
// Fixtures
// =============================================================================

const packageJson = (packageManager?: string): string =>
  JSON.stringify(
    packageManager === undefined
      ? { name: 'sovrium', version: '0.22.2' }
      : { name: 'sovrium', version: '0.22.2', packageManager },
    null,
    2
  )

const agentsMd = (runtimeVersion: string, tableVersion: string): string =>
  [
    '# AGENTS.md',
    '',
    '## Quick Reference',
    '',
    `**Runtime**: Bun ${runtimeVersion} (NOT Node.js)`,
    '',
    '## Core Stack',
    '',
    '| Technology | Version | Purpose | Docs |',
    '|-----------|---------|---------|------|',
    `| **Bun** | ${tableVersion} | Runtime & package manager | @docs/infrastructure/runtime/bun.md |`,
    '| **TypeScript** | ^6.0.3 | Type-safe language | @docs/infrastructure/language/typescript.md |',
    '',
    '## LLM Documentation URLs',
    '',
    '| Technology | llms.txt URL | When to Fetch |',
    '|-----------|-------------|---------------|',
    // The decoy: same first cell, a URL where the version would be.
    '| **Bun** | https://bun.sh/llms.txt | Bun APIs, runtime features, package manager |',
    '',
  ].join('\n')

const reading = (source: string, version: string): Reading => ({
  source,
  extraction: { ok: true, version },
})

const unreadable = (source: string, reason: string): Reading => ({
  source,
  extraction: { ok: false, reason },
})

// =============================================================================
// package.json
// =============================================================================

describe('extractPackageManagerVersion', () => {
  test('reads an exact bun pin', () => {
    const result = extractPackageManagerVersion(packageJson('bun@1.4.0'))
    expect(result).toEqual({ ok: true, version: '1.4.0' })
  })

  test('FAILS when the field is absent entirely', () => {
    const result = extractPackageManagerVersion(packageJson())
    expect(result.ok).toBe(false)
    expect(result.ok === false && result.reason).toContain('no string `packageManager`')
  })

  test('FAILS on a non-bun package manager', () => {
    const result = extractPackageManagerVersion(packageJson('pnpm@9.0.0'))
    expect(result.ok).toBe(false)
    expect(result.ok === false && result.reason).toContain('not a bun pin')
  })

  test.each(['bun@1.4', 'bun@latest', 'bun@^1.4.0', 'bun@'])(
    'FAILS on the unparseable pin %p rather than accepting it',
    (pin) => {
      const result = extractPackageManagerVersion(packageJson(pin))
      expect(result.ok).toBe(false)
    }
  )

  test('FAILS on malformed JSON instead of throwing', () => {
    const result = extractPackageManagerVersion('{ not json')
    expect(result.ok).toBe(false)
    expect(result.ok === false && result.reason).toContain('not valid JSON')
  })
})

// =============================================================================
// AGENTS.md
// =============================================================================

describe('sliceSection', () => {
  test('returns only the named section body', () => {
    const section = sliceSection(agentsMd('1.4.0', '1.4.0'), 'Core Stack')
    expect(section).toContain('| **Bun** | 1.4.0 |')
    expect(section).not.toContain('llms.txt')
  })

  test('returns undefined for an absent heading', () => {
    expect(sliceSection(agentsMd('1.4.0', '1.4.0'), 'Nonexistent Section')).toBeUndefined()
  })
})

describe('extractAgentsMdRuntimeVersion', () => {
  test('reads the `**Runtime**: Bun X.Y.Z` line', () => {
    expect(extractAgentsMdRuntimeVersion(agentsMd('1.4.0', '1.4.0'))).toEqual({
      ok: true,
      version: '1.4.0',
    })
  })

  test('FAILS when the line is gone', () => {
    const result = extractAgentsMdRuntimeVersion('# AGENTS.md\n\nnothing here\n')
    expect(result.ok).toBe(false)
  })
})

describe('extractAgentsMdTableVersion', () => {
  test('reads the Core Stack row, not the llms.txt row with the same first cell', () => {
    expect(extractAgentsMdTableVersion(agentsMd('1.4.0', '1.4.0'))).toEqual({
      ok: true,
      version: '1.4.0',
    })
  })

  test('reads the table row independently of the Runtime line', () => {
    expect(extractAgentsMdTableVersion(agentsMd('1.3.14', '1.4.0'))).toEqual({
      ok: true,
      version: '1.4.0',
    })
  })

  test('FAILS when the `## Core Stack` heading is gone', () => {
    const result = extractAgentsMdTableVersion(
      agentsMd('1.4.0', '1.4.0').replace('## Core Stack', '## Stack Of Cores')
    )
    expect(result.ok).toBe(false)
    expect(result.ok === false && result.reason).toContain('no `## Core Stack` heading')
  })

  test('FAILS when the Core Stack row states a non-triple version', () => {
    const result = extractAgentsMdTableVersion(agentsMd('1.4.0', '^1.4.0'))
    expect(result.ok).toBe(false)
    expect(result.ok === false && result.reason).toContain('not an exact X.Y.Z version')
  })
})

// =============================================================================
// Evaluation
// =============================================================================

const ALL_SOURCES = [
  'package.json (packageManager)',
  'AGENTS.md (Runtime line)',
  'AGENTS.md (Core Stack row)',
] as const

const FIRST_SOURCE = ALL_SOURCES[0]

describe('evaluateBunVersionDrift', () => {
  test('passes when all three agree', () => {
    const outcome = evaluateBunVersionDrift(ALL_SOURCES.map((s) => reading(s, '1.4.0')))
    expect(outcome.ok).toBe(true)
    expect(outcome.report).toContain('all 3 declarations agree on 1.4.0')
  })

  // Each source gets its OWN case. A single "one of them differs" test would
  // still pass if the comparison only ever looked at two of the three.
  for (const odd of ALL_SOURCES) {
    test(`goes RED when ${odd} alone disagrees`, () => {
      const outcome = evaluateBunVersionDrift(
        ALL_SOURCES.map((s) => reading(s, s === odd ? '1.3.14' : '1.4.0'))
      )
      expect(outcome.ok).toBe(false)
      expect(outcome.report).toContain('2 different versions declared')
      // The report must name the divergent source, not just the count.
      expect(outcome.report).toContain(odd)
    })
  }

  for (const missing of ALL_SOURCES) {
    test(`goes RED when ${missing} cannot be read at all`, () => {
      const outcome = evaluateBunVersionDrift(
        ALL_SOURCES.map((s) =>
          s === missing ? unreadable(s, 'file not found') : reading(s, '1.4.0')
        )
      )
      expect(outcome.ok).toBe(false)
      expect(outcome.report).toContain('[unreadable]')
      expect(outcome.report).toContain(missing)
    })
  }

  test('an unreadable source is fatal even when every readable one agrees', () => {
    // The silent-pass shape: 2 of 3 agree, so a naive "distinct.length === 1"
    // over only the resolved readings would report green.
    const outcome = evaluateBunVersionDrift([
      ...ALL_SOURCES.slice(1).map((s) => reading(s, '1.4.0')),
      unreadable(FIRST_SOURCE, 'anchor moved'),
    ])
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain('FAILURE, not a pass')
  })

  test('reports every divergent version when three disagree', () => {
    const outcome = evaluateBunVersionDrift([
      reading('a', '1.4.0'),
      reading('b', '1.3.14'),
      reading('c', '1.2.0'),
    ])
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain('3 different versions declared')
  })

  test('an EMPTY source set is a failure, never a vacuous pass', () => {
    const outcome = evaluateBunVersionDrift([])
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain('ZERO sources')
  })
})

// =============================================================================
// Integration — the real tree
// =============================================================================

describe('collectBunVersionReadings (real tree)', () => {
  test('every declared source RESOLVES to a version', () => {
    // Deliberately asserts resolvability, NOT agreement. Agreement is the gate's
    // job and is legitimately red while a bump is half-applied in a worktree;
    // an agreement assertion here would invite someone to "fix" the test by
    // weakening the check.
    const readings = collectBunVersionReadings()
    expect(readings).toHaveLength(3)
    for (const r of readings) {
      expect({ source: r.source, ok: r.extraction.ok }).toEqual({ source: r.source, ok: true })
    }
  })
})
