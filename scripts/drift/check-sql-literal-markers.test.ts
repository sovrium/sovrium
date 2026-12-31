/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { REAL_TREE_TEST_TIMEOUT_MS } from '../lib/real-tree-test-budget'
import {
  countsByFile,
  outOfScope,
  regressions,
  runSqlLiteralMarkers,
  scanCalls,
  scanSource,
  staleScopes,
} from './check-sql-literal-markers'

const REPO = 'src/infrastructure/database/repositories/probe.ts'

describe('scanSource', () => {
  test('finds an escaping call and a non-literal sql.raw, with their lines', () => {
    const found = scanSource(REPO, 'const a = 1\nconst b = escapeSqlString(v)\nsql.raw(column)\n')
    expect(found.map((f) => [f.kind, f.line])).toEqual([
      ['escaping', 2],
      ['raw', 3],
    ])
  })

  test('formatSqlValue is escaping too', () => {
    expect(scanSource(REPO, 'formatSqlValue(v)').map((f) => f.kind)).toEqual(['escaping'])
  })

  test('a literal or interpolation-free template sql.raw is silent', () => {
    expect(scanSource(REPO, "sql.raw('DESC'); sql.raw(`NULLS LAST`)")).toEqual([])
  })

  test('an interpolated template is not a literal', () => {
    expect(scanSource(REPO, 'sql.raw(`"${field}" DESC`)')).toHaveLength(1)
  })

  test('a marker on the line or the line above clears the site; a bare marker does not', () => {
    expect(scanSource(REPO, 'sql.raw(dir) // sql-literal: keyword -- ASC or DESC only')).toEqual([])
    expect(
      scanSource(REPO, '// sql-literal: number -- a clamped integer\nsql.raw(String(n))')
    ).toEqual([])
    expect(scanSource(REPO, 'sql.raw(dir) // sql-literal: keyword')).toHaveLength(1)
    expect(scanSource(REPO, 'sql.raw(dir) // sql-literal: whatever -- reason')).toHaveLength(1)
  })

  test('a method named raw on another object is not sql.raw', () => {
    expect(scanSource(REPO, 'String.raw(x); db.raw(x)')).toEqual([])
  })
})

describe('scope', () => {
  test('DDL generators may escape and splice', () => {
    const ddl = 'src/infrastructure/database/generators/probe.ts'
    expect(outOfScope(scanSource(ddl, 'escapeSqlString(v); sql.raw(x)'))).toEqual([])
  })

  test('database/sql/ is read file by file: a runtime helper there is a finding', () => {
    for (const file of [
      'src/infrastructure/database/sql/sql-utils.ts',
      'src/infrastructure/database/sql/dialect-sql-helpers.ts',
      'src/infrastructure/database/sql/translatable-value-sql.ts',
    ]) {
      expect(outOfScope(scanSource(file, 'escapeSqlString(v)')).map((f) => f.kind)).toEqual([
        'escaping',
      ])
    }
  })

  test('a listed DDL generator under database/sql/ may escape and splice', () => {
    for (const file of [
      'src/infrastructure/database/sql/sql-column-generators.ts',
      'src/infrastructure/database/sql/sql-check-constraints.ts',
      'src/infrastructure/database/sql/sql-translatable-columns.ts',
    ]) {
      expect(outOfScope(scanSource(file, 'escapeSqlString(v); sql.raw(x)'))).toEqual([])
    }
  })

  test('the escaping-only file still counts its raw splices', () => {
    const file = 'src/infrastructure/database/table-queries/filter-ddl-text.ts'
    expect(
      outOfScope(scanSource(file, 'escapeSqlString(v); sql.raw(op)')).map((f) => f.kind)
    ).toEqual(['raw'])
  })
})

describe('scanCalls', () => {
  test('keeps marked calls, flagged as marked, so marking never moves the floor', () => {
    const calls = scanCalls(REPO, 'sql.raw(a) // sql-literal: keyword -- ASC or DESC\n\nsql.raw(b)')
    expect(calls.map((c) => c.marked)).toEqual([true, false])
    expect(
      scanSource(REPO, 'sql.raw(a) // sql-literal: keyword -- ASC or DESC\n\nsql.raw(b)')
    ).toHaveLength(1)
  })
})

describe('staleScopes', () => {
  test('a scope no call falls under is stale; a scope with a marked call is not', () => {
    const live = [
      { file: 'src/domain/kernel/sql/escape.ts' },
      { file: 'src/infrastructure/database/generators/x.ts' },
      { file: 'src/infrastructure/database/sql/sql-column-generators.ts' },
      { file: 'src/infrastructure/database/sql/sql-check-constraints.ts' },
      { file: 'src/infrastructure/database/sql/sql-translatable-columns.ts' },
      { file: 'src/infrastructure/database/ai-knowledge-listener.ts' },
      { file: 'src/infrastructure/database/table-queries/filter-ddl-text.ts' },
    ]
    expect(staleScopes(live)).toEqual([])
    expect(staleScopes(live.slice(1))).toEqual(['src/domain/kernel/sql/'])
  })
})

describe('baseline ratchet', () => {
  test('counts only raw findings, per file', () => {
    expect(countsByFile(scanSource(REPO, 'escapeSqlString(v); sql.raw(a); sql.raw(b)'))).toEqual({
      [REPO]: 2,
    })
  })

  test('a rise or a new file is a regression; a drop is not', () => {
    expect(regressions({ a: 2, b: 1, c: 1 }, { a: 2, b: 3 })).toEqual([
      'c: 1 unmarked (baseline 0)',
    ])
    expect(regressions({ a: 3 }, { a: 2 })).toEqual(['a: 3 unmarked (baseline 2)'])
  })
})

test(
  'the tree passes against its committed baseline',
  () => {
    expect(runSqlLiteralMarkers().ok).toBe(true)
  },
  REAL_TREE_TEST_TIMEOUT_MS
)
