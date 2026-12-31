/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Result, Schema } from 'effect'
import { AppSchema } from '@/domain/models/app'
import { buildDecodeIssueReport } from '@/domain/models/app/app-excess-property-report'
import { KNOWN_FIELD_TYPES } from './fields/field-types/advanced/unknown-field'
import { REMOVED_TABLES_HINTS, migrationHintForRemovedTablesKey } from './removed-keys'
import type { SchemaIssue } from 'effect'

describe('migrationHintForRemovedTablesKey', () => {
  test('says nothing about a key it does not list', () => {
    expect(migrationHintForRemovedTablesKey('tables[0]', 'name')).toBeUndefined()
    expect(migrationHintForRemovedTablesKey('tables[0].fields[1]', 'type')).toBeUndefined()
  })

  test('refuses `allowForceDelete` on a table, naming the hard delete that ships', () => {
    const hint = migrationHintForRemovedTablesKey('tables[3]', 'allowForceDelete')
    expect(hint).toContain('`allowForceDelete` has been removed')
    expect(hint).toContain('`?permanent=true`')
  })

  test('refuses `activityLog` on a table, naming the changed-field entries every table keeps', () => {
    const hint = migrationHintForRemovedTablesKey('tables[0]', 'activityLog')
    expect(hint).toContain('`activityLog` has been removed')
    expect(hint).toContain('every table is now logged')
    expect(hint).toContain('only the fields a write changed')
  })

  test('says nothing about `allowForceDelete` below a table', () => {
    expect(
      migrationHintForRemovedTablesKey('tables[0].fields[1]', 'allowForceDelete')
    ).toBeUndefined()
  })

  test("refuses a field's `model`, naming AI_MODEL", () => {
    expect(migrationHintForRemovedTablesKey('tables[0].fields[3]', 'model')).toContain('`AI_MODEL`')
  })

  test('says nothing about `model` on a table itself', () => {
    expect(migrationHintForRemovedTablesKey('tables[0]', 'model')).toBeUndefined()
  })

  test("refuses the two spam keys of a table's guest comments, naming the protection always on", () => {
    const path = 'tables[1].comments.spamProtection'
    expect(migrationHintForRemovedTablesKey(path, 'honeypot')).toContain('always on')
    expect(migrationHintForRemovedTablesKey(path, 'rateLimitPerIp')).toContain(
      'five comments a minute'
    )
    expect(migrationHintForRemovedTablesKey(path, 'blockedWords')).toBeUndefined()
    expect(migrationHintForRemovedTablesKey('tables[1].comments', 'honeypot')).toBeUndefined()
  })

  test("refuses a view's `refreshOnMigration` and its refresh's `concurrently`, naming what replaces each", () => {
    expect(migrationHintForRemovedTablesKey('tables[0].views[2]', 'refreshOnMigration')).toContain(
      'every migration that changes a materialized view'
    )
    expect(
      migrationHintForRemovedTablesKey('tables[0].views[2].refresh', 'concurrently')
    ).toContain('`refresh.key`')
    expect(migrationHintForRemovedTablesKey('tables[0].views[2]', 'concurrently')).toBeUndefined()
    expect(migrationHintForRemovedTablesKey('tables[0]', 'refreshOnMigration')).toBeUndefined()
  })

  test('refuses `accessMethods` in the postgres block, naming DATABASE_TABLE_ACCESS_METHOD', () => {
    expect(migrationHintForRemovedTablesKey('postgres', 'accessMethods')).toContain(
      '`DATABASE_TABLE_ACCESS_METHOD`'
    )
    expect(migrationHintForRemovedTablesKey('postgres', 'columns')).toBeUndefined()
  })

  test("refuses a table's `indexes`, naming the derivation and the table's `unique`", () => {
    const hint = migrationHintForRemovedTablesKey('tables[2]', 'indexes')
    expect(hint).toContain('`indexes` has been removed')
    expect(hint).toContain('how the app reads it')
    expect(hint).toContain("table's `unique`")
    expect(migrationHintForRemovedTablesKey('tables[2].fields[0]', 'indexes')).toBeUndefined()
  })

  test('refuses `indexed` on a field of any type, naming the derivation', () => {
    const hint = migrationHintForRemovedTablesKey('tables[0].fields[4]', 'indexed')
    expect(hint).toContain('`indexed` has been removed')
    expect(hint).toContain('compares it or sorts on it')
    expect(migrationHintForRemovedTablesKey('tables[0]', 'indexed')).toBeUndefined()
  })

  test("refuses `aiAccess` on a table, naming the table's permissions", () => {
    const hint = migrationHintForRemovedTablesKey('tables[0]', 'aiAccess')
    expect(hint).toContain('`aiAccess` has been removed')
    expect(hint).toContain('`permissions`')
    expect(migrationHintForRemovedTablesKey('tables[0].fields[1]', 'aiAccess')).toBeUndefined()
  })

  test('every removed key has a message that names the key and says it was removed', () => {
    for (const [key, hint] of REMOVED_TABLES_HINTS) {
      expect(hint).toContain(`\`${key}\``)
      expect(hint).toContain('has been removed')
    }
  })
})

/** The report a start prints for `config`, decoded as the loader decodes it. */
const reportFor = (config: unknown): string => {
  const result = Schema.decodeUnknownResult(AppSchema)(config, {
    onExcessProperty: 'error',
    errors: 'all',
  })
  if (Result.isSuccess(result)) return ''
  const { issue } = result.failure as { readonly issue: SchemaIssue.Issue }
  return buildDecodeIssueReport(issue, new Map()).join('\n')
}

/** An app of one table whose one field of `type` carries `extra`. */
const appWithField = (type: string, extra: Record<string, unknown>): unknown => ({
  name: 'desk',
  tables: [{ id: 1, name: 'items', fields: [{ id: 1, name: 'item', type, ...extra }] }],
})

describe('a config still carrying `indexed` or `indexes`, through the real decode', () => {
  test.each(
    [...KNOWN_FIELD_TYPES].flatMap((type) => [[type, true] as const, [type, false] as const])
  )('refuses `indexed` on a %s field (indexed: %p), naming the derivation', (type, indexed) => {
    const report = reportFor(appWithField(type, { indexed }))
    expect(report).toContain('`indexed` has been removed from fields')
    expect(report).toContain('how the app reads it')
  })

  test.each([
    ['a plain entry', { name: 'idx_orders_status', fields: ['status'] }],
    ['a unique entry', { name: 'uq_orders_reference', fields: ['reference'], unique: true }],
  ])('refuses `indexes` holding %s, naming views and `unique`', (_label, entry) => {
    const report = reportFor({
      name: 'desk',
      tables: [
        {
          id: 1,
          name: 'orders',
          fields: [
            { id: 1, name: 'status', type: 'single-line-text' },
            { id: 2, name: 'reference', type: 'single-line-text' },
          ],
          indexes: [entry],
        },
      ],
    })
    expect(report).toContain('`indexes` has been removed from a table')
    expect(report).toContain("table's `unique`")
    expect(report).toContain('`name`')
    expect(report).toContain('view')
  })
})

describe('a config still carrying `aiAccess` on a table, through the real decode', () => {
  test.each([true, false, { operations: ['read', 'list'] }])(
    'refuses `aiAccess: %p`, naming the key as removed',
    (aiAccess) => {
      const report = reportFor({
        name: 'crm',
        tables: [
          {
            id: 1,
            name: 'contacts',
            fields: [{ id: 1, name: 'n', type: 'single-line-text' }],
            aiAccess,
          },
        ],
      })
      expect(report).toContain('`aiAccess` has been removed from tables')
    }
  )
})
