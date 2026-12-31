/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  detectDrift,
  formatFindings,
  parseDocClaims,
  scanSpecSources,
} from './check-sqlite-coverage-drift'

// =============================================================================
// scanSpecSources
// =============================================================================

describe('scanSpecSources', () => {
  test('detects eachDialect specs and SQLITE probe IDs', () => {
    const files = new Map<string, string>([
      [
        'specs/tables/relationships.spec.ts',
        `import { eachDialect } from '../fixtures/dialect-parameterize'\n` +
          `eachDialect('FK workflow', (dialect) => {\n  test('APP-TABLES-FK-REGRESSION', () => {})\n})\n`,
      ],
      [
        'specs/records-api/filtering-sorting.spec.ts',
        `test('APP-RECORDS-AGGREGATE-SUM-SQLITE-001: ...', () => {})\n` +
          `test('APP-RECORDS-LIST-COUNT-SQLITE-001: ...', () => {})\n`,
      ],
      ['specs/plain/no-dialect.spec.ts', `test('APP-PLAIN-001: nothing special', () => {})\n`],
    ])

    const result = scanSpecSources(files)

    expect([...result.eachDialectSpecs].sort()).toEqual(['specs/tables/relationships.spec.ts'])
    expect([...result.sqliteProbeIds].sort()).toEqual([
      'APP-RECORDS-AGGREGATE-SUM-SQLITE-001',
      'APP-RECORDS-LIST-COUNT-SQLITE-001',
    ])
  })

  test('does NOT treat the eachDialect import alone as a usage', () => {
    // Edge case: a file that imports but the call site matters. The regex matches
    // `eachDialect(` so an import line `import { eachDialect } from ...` (no call)
    // must not register. We assert the positive call form is required.
    const files = new Map<string, string>([
      ['specs/import-only.spec.ts', `import { eachDialect } from '../fixtures'\n`],
    ])

    const result = scanSpecSources(files)

    expect(result.eachDialectSpecs.size).toBe(0)
  })
})

// =============================================================================
// parseDocClaims
// =============================================================================

describe('parseDocClaims', () => {
  test('records a spec path as parameterized only on a [parameterized] line', () => {
    const doc = [
      '| `specs/tables/relationships.spec.ts` | 4 | `[parameterized]` ✅ | FK |',
      '| `specs/records-api/filtering-sorting.spec.ts @regression` | Not parameterized — pg-only |',
      'The `APP-RECORDS-AGGREGATE-SUM-SQLITE-001` probe locks the contract.',
    ].join('\n')

    const claims = parseDocClaims(doc)

    expect([...claims.parameterizedSpecs]).toEqual(['specs/tables/relationships.spec.ts'])
    // filtering-sorting is mentioned but NOT on a [parameterized] line → excluded.
    expect(claims.parameterizedSpecs.has('specs/records-api/filtering-sorting.spec.ts')).toBe(false)
    expect([...claims.sqliteProbeIds]).toEqual(['APP-RECORDS-AGGREGATE-SUM-SQLITE-001'])
  })
})

// =============================================================================
// detectDrift — the core
// =============================================================================

describe('detectDrift', () => {
  test('PASS: doc and specs agree → no findings', () => {
    const specs = scanSpecSources(
      new Map([
        ['specs/a.spec.ts', `eachDialect('x', (d) => {})\n`],
        ['specs/b.spec.ts', `test('APP-FOO-SQLITE-001', () => {})\n`],
      ])
    )
    const doc = parseDocClaims(
      [
        '| `specs/a.spec.ts` | 1 | `[parameterized]` ✅ |',
        'Probe `APP-FOO-SQLITE-001` covers the SQLite path.',
      ].join('\n')
    )

    expect(detectDrift(specs, doc)).toEqual([])
  })

  test('FAIL: an undocumented eachDialect spec is flagged', () => {
    const specs = scanSpecSources(
      new Map([
        ['specs/a.spec.ts', `eachDialect('x', (d) => {})\n`],
        // New eachDialect spec the doc does not know about yet:
        ['specs/new-feature.spec.ts', `eachDialect('y', (d) => {})\n`],
      ])
    )
    const doc = parseDocClaims('| `specs/a.spec.ts` | 1 | `[parameterized]` ✅ |')

    const findings = detectDrift(specs, doc)

    expect(findings).toHaveLength(1)
    expect(findings[0]?.kind).toBe('undocumented-eachDialect')
    expect(findings[0]?.subject).toBe('specs/new-feature.spec.ts')
  })

  test('FAIL: an undocumented *-SQLITE-* probe ID is flagged', () => {
    const specs = scanSpecSources(
      new Map([['specs/a.spec.ts', `test('APP-NEW-PROBE-SQLITE-001', () => {})\n`]])
    )
    const doc = parseDocClaims('No probe IDs documented here.')

    const findings = detectDrift(specs, doc)

    expect(findings).toHaveLength(1)
    expect(findings[0]?.kind).toBe('undocumented-sqlite-probe')
    expect(findings[0]?.subject).toBe('APP-NEW-PROBE-SQLITE-001')
  })

  test('FAIL: a stale [parameterized] doc claim is flagged', () => {
    // Doc still claims specs/removed.spec.ts is parameterized, but it no longer
    // uses eachDialect (e.g. the wrapper was reverted).
    const specs = scanSpecSources(new Map([['specs/a.spec.ts', `eachDialect('x', (d) => {})\n`]]))
    const doc = parseDocClaims(
      [
        '| `specs/a.spec.ts` | 1 | `[parameterized]` ✅ |',
        '| `specs/removed.spec.ts` | 2 | `[parameterized]` ✅ |',
      ].join('\n')
    )

    const findings = detectDrift(specs, doc)

    expect(findings).toHaveLength(1)
    expect(findings[0]?.kind).toBe('stale-parameterized-claim')
    expect(findings[0]?.subject).toBe('specs/removed.spec.ts')
  })

  test('FAIL: a stale *-SQLITE-* probe doc claim is flagged', () => {
    const specs = scanSpecSources(
      new Map([['specs/a.spec.ts', `test('APP-FOO-SQLITE-001', () => {})\n`]])
    )
    const doc = parseDocClaims('Probes `APP-FOO-SQLITE-001` and `APP-GONE-SQLITE-009` are tracked.')

    const findings = detectDrift(specs, doc)

    expect(findings).toHaveLength(1)
    expect(findings[0]?.kind).toBe('stale-sqlite-probe-claim')
    expect(findings[0]?.subject).toBe('APP-GONE-SQLITE-009')
  })

  test('reports multiple drift kinds simultaneously, findings sorted within kind', () => {
    const specs = scanSpecSources(
      new Map([
        ['specs/z.spec.ts', `eachDialect('z', (d) => {})\n`],
        ['specs/a.spec.ts', `eachDialect('a', (d) => {})\n`],
      ])
    )
    const doc = parseDocClaims('Nothing documented.')

    const findings = detectDrift(specs, doc)

    expect(findings.map((f) => f.subject)).toEqual(['specs/a.spec.ts', 'specs/z.spec.ts'])
  })
})

// =============================================================================
// formatFindings
// =============================================================================

describe('formatFindings', () => {
  test('renders the consistent message when there is no drift', () => {
    expect(formatFindings([])).toContain('no drift')
  })

  test('groups findings by kind and lists subjects', () => {
    const report = formatFindings([
      {
        kind: 'undocumented-eachDialect',
        subject: 'specs/new.spec.ts',
        message: 'm',
      },
      {
        kind: 'stale-sqlite-probe-claim',
        subject: 'APP-GONE-SQLITE-009',
        message: 'm',
      },
    ])

    expect(report).toContain('drift detected (2 finding(s))')
    expect(report).toContain('specs/new.spec.ts')
    expect(report).toContain('APP-GONE-SQLITE-009')
    expect(report).toContain('sqlite-parameterization-coverage.md')
  })
})
