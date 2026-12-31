/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { diffCheckClauses, extractCheckClauses } from './sql-check-clauses'

const table = (statusOptions: string, extra = '') => `CREATE TABLE "articles" (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  status TEXT${extra},
  CONSTRAINT articles_migration_temp_check_status_enum CHECK (status IN (${statusOptions}))
)`

describe('extractCheckClauses', () => {
  test('returns each clause without its constraint name', () => {
    expect(extractCheckClauses(table(`'draft', 'published'`))).toEqual([
      `CHECK (status IN ('draft', 'published'))`,
    ])
  })

  test('keeps parentheses and keywords inside option values as data', () => {
    const ddl = `CREATE TABLE t (s TEXT, CONSTRAINT c CHECK (s IN ('a) CHECK (b', 'it''s')))`
    expect(extractCheckClauses(ddl)).toEqual([`CHECK (s IN ('a) CHECK (b', 'it''s'))`])
  })

  test('collapses layout outside quoted runs only', () => {
    const ddl = `CREATE TABLE t (s TEXT,
      CONSTRAINT c CHECK (
        s   IN ('two  spaces')
      ))`
    expect(extractCheckClauses(ddl)).toEqual([`CHECK ( s IN ('two  spaces') )`])
  })

  test('ignores a constraint name that merely starts with check', () => {
    expect(extractCheckClauses(`CREATE TABLE t (check_x TEXT, "CHECK (" TEXT)`)).toEqual([])
  })

  test('skips a clause that is never closed', () => {
    expect(extractCheckClauses(`CREATE TABLE t (s TEXT CHECK (s > 0`)).toEqual([])
  })
})

describe('diffCheckClauses', () => {
  test('reports nothing when the live table enforces what is declared, whatever the names', () => {
    const live = table(`'draft', 'published'`).replace('articles_migration_temp_', '')
    expect(diffCheckClauses(live, table(`'draft', 'published'`))).toEqual({
      missing: [],
      unexpected: [],
    })
  })

  test('reports the new option list as missing and the old one as unexpected', () => {
    expect(
      diffCheckClauses(table(`'draft', 'published'`), table(`'draft', 'scheduled', 'published'`))
    ).toEqual({
      missing: [`CHECK (status IN ('draft', 'scheduled', 'published'))`],
      unexpected: [`CHECK (status IN ('draft', 'published'))`],
    })
  })
})
