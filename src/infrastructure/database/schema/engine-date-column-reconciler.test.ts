/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { SQLITE_ISO_NOW } from '../sql/dialect-ddl'
import {
  collectEngineDateCandidates,
  withEngineDateDefaults,
} from './engine-date-column-reconciler'
import type { App } from '@/domain/models/app'

const OLD_DDL = [
  'CREATE TABLE costs (',
  '  id INTEGER PRIMARY KEY AUTOINCREMENT,',
  '  label TEXT NOT NULL,',
  '  created_at TEXT,',
  '  "updated_at" TEXT,',
  '  deleted_at TEXT',
  ')',
].join('\n')

describe('withEngineDateDefaults', () => {
  test('gives each named column the engine default, nullable, and leaves every other line', () => {
    const patched = withEngineDateDefaults(OLD_DDL, ['created_at', 'updated_at'])
    expect(patched).toBe(
      [
        'CREATE TABLE costs (',
        '  id INTEGER PRIMARY KEY AUTOINCREMENT,',
        '  label TEXT NOT NULL,',
        `  created_at TEXT DEFAULT (${SQLITE_ISO_NOW}),`,
        `  updated_at TEXT DEFAULT (${SQLITE_ISO_NOW}),`,
        '  deleted_at TEXT',
        ')',
      ].join('\n')
    )
    expect(patched).not.toContain('NOT NULL DEFAULT')
  })

  test('refuses a definition where a column is not found on exactly one line', () => {
    expect(
      withEngineDateDefaults('CREATE TABLE costs (id INTEGER, created_at TEXT)', ['created_at'])
    ).toBeUndefined()
    expect(withEngineDateDefaults(OLD_DDL, ['starts_at'])).toBeUndefined()
  })
})

const app = (fields: readonly { readonly name: string; readonly type: string }[]): App =>
  ({
    name: 'team-costs',
    tables: [{ id: 1, name: 'costs', fields: fields.map((field, i) => ({ id: i + 1, ...field })) }],
  }) as unknown as App

describe('collectEngineDateCandidates', () => {
  test('names a table declaring created_at or updated_at under another type', () => {
    const candidates = collectEngineDateCandidates(
      app([
        { name: 'created_at', type: 'datetime' },
        { name: 'updated_at', type: 'datetime' },
        { name: 'deleted_at', type: 'datetime' },
      ])
    )
    expect(candidates.map(({ relation, columns }) => ({ relation, columns }))).toEqual([
      { relation: 'costs', columns: ['created_at', 'updated_at'] },
    ])
  })

  test('leaves a table whose dates are declared with their own type, or not declared', () => {
    expect(collectEngineDateCandidates(app([{ name: 'created_at', type: 'created-at' }]))).toEqual(
      []
    )
    expect(collectEngineDateCandidates(app([{ name: 'starts_at', type: 'datetime' }]))).toEqual([])
  })
})
