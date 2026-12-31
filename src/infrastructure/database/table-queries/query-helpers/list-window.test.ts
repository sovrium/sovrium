/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { sql, type SQL } from 'drizzle-orm'
import { PgDialect } from 'drizzle-orm/pg-core'
import { SQLiteDialect } from 'drizzle-orm/sqlite-core'
import { dialectSqlStrategyFor } from '@/infrastructure/database/sql/dialect-sql-strategy'
import {
  beyondOrganizations,
  type TenantDialect,
} from '@/infrastructure/database/table-queries/statement/tenant-relation'
import { aggregateRelationOf, keyedByIdAlone, windowIdsCondition } from './list-window'
import type { Table } from '@/domain/models/app/tables'

const tables = [
  { id: 1, name: 'clients', fields: [{ id: 1, name: 'tier', type: 'single-line-text' }] },
  {
    id: 2,
    name: 'projects',
    fields: [
      { id: 1, name: 'status', type: 'single-line-text' },
      { id: 2, name: 'client', type: 'relationship', relatedTable: 'clients' },
      {
        id: 3,
        name: 'client_tier',
        type: 'lookup',
        relationshipField: 'client',
        relatedField: 'tier',
      },
    ],
  },
] as unknown as readonly Table[]

const on = (kind: 'postgres' | 'sqlite'): TenantDialect =>
  beyondOrganizations({ kind, sql: dialectSqlStrategyFor(kind) })

const render = (kind: 'postgres' | 'sqlite', fragment: Readonly<SQL> | undefined): string =>
  fragment === undefined
    ? 'undefined'
    : (kind === 'postgres' ? new PgDialect() : new SQLiteDialect()).sqlToQuery(fragment as SQL).sql

const window = (overrides: Partial<Parameters<typeof windowIdsCondition>[1]> = {}) => ({
  tableName: 'projects',
  tables,
  limit: 25,
  keyedById: true,
  relevanceOrdered: false,
  clauses: {
    where: sql` WHERE deleted_at IS NULL`,
    orderBy: sql` ORDER BY "id" ASC`,
    page: sql` LIMIT 25`,
  },
  ...overrides,
})

describe('windowIdsCondition', () => {
  test('PostgreSQL reads the ids as one array it computes before the view', () => {
    expect(render('postgres', windowIdsCondition(on('postgres'), window()))).toBe(
      '"id" = ANY(ARRAY(SELECT "id" FROM projects_base AS "projects" WHERE deleted_at IS NULL ORDER BY "id" ASC LIMIT 25))'
    )
  })

  test('SQLite reads the ids as an IN list', () => {
    expect(render('sqlite', windowIdsCondition(on('sqlite'), window()))).toBe(
      '"id" IN (SELECT "id" FROM projects_base AS "projects" WHERE deleted_at IS NULL ORDER BY "id" ASC LIMIT 25)'
    )
  })

  test('a lookup the filter names is computed on the stored rows, the others are not', () => {
    const filter = { and: [{ field: 'client_tier', operator: 'equals', value: 'gold' }] }
    const condition = render('postgres', windowIdsCondition(on('postgres'), window({ filter })))
    expect(condition).toContain('AS client_tier FROM projects_base AS base LEFT JOIN clients AS')
    expect(condition).not.toContain('FROM "projects"')
  })

  // The WHERE builder reads a node with no operator as a group, and an `or` before an `and`.
  test.each([
    [
      'a group that also names a field',
      {
        and: [{ field: 'status', and: [{ field: 'client_tier', operator: 'equals', value: 'x' }] }],
      },
    ],
    [
      'a node holding both an and and an or',
      {
        and: [
          {
            and: [{ field: 'status', operator: 'equals', value: 'open' }],
            or: [{ field: 'client_tier', operator: 'equals', value: 'x' }],
          },
        ],
      },
    ],
  ] as const)('the column the WHERE builder reads is computed for %s', (_label, filter) => {
    const condition = render('sqlite', windowIdsCondition(on('sqlite'), window({ filter })))
    expect(condition).toContain('AS client_tier, base.* FROM projects_base AS base')
  })

  test.each([
    ['no page to take', { limit: undefined }],
    ['a table keyed on other columns', { keyedById: false }],
    ['a word-search relevance order', { relevanceOrdered: true }],
    ['a masked lookup', { lookupMasks: [{ lookup: 'client_tier' }] }],
    ['no table definitions', { tables: undefined }],
    ['a table with no view', { tableName: 'clients' }],
    [
      'a word search in the filter',
      {
        filter: {
          and: [
            {
              field: 'status',
              operator: 'matchesWords',
              value: { query: 'late', table: 'projects', mirrored: true },
            },
          ],
        },
      },
    ],
  ] as const)('stays one read over the view for %s', (_label, overrides) => {
    expect(windowIdsCondition(on('sqlite'), window(overrides))).toBeUndefined()
    expect(windowIdsCondition(on('postgres'), window(overrides))).toBeUndefined()
  })
})

describe('keyedByIdAlone', () => {
  test('a table keyed on its id alone', () => {
    expect(keyedByIdAlone(undefined)).toBe(true)
    expect(keyedByIdAlone({ type: 'auto-increment' })).toBe(true)
    expect(keyedByIdAlone({ type: 'composite', fields: ['id'] })).toBe(true)
  })

  test('a composite key, holding the id beside another column or not at all', () => {
    expect(keyedByIdAlone({ type: 'composite', fields: ['id', 'line'] })).toBe(false)
    expect(keyedByIdAlone({ type: 'composite', fields: ['order', 'line'] })).toBe(false)
  })
})

describe('aggregateRelationOf', () => {
  test('a plain total counts the stored rows', () => {
    const relation = aggregateRelationOf(on('sqlite'), { tableName: 'projects', tables })
    expect(render('sqlite', relation)).toBe('projects_base AS "projects"')
  })

  test('a figure over a stored column reads the stored rows alone', () => {
    const relation = aggregateRelationOf(on('postgres'), {
      tableName: 'projects',
      tables,
      fields: ['status'],
    })
    expect(render('postgres', relation)).toBe('projects_base AS "projects"')
  })

  test('a figure over a lookup computes that lookup, and no other column', () => {
    const relation = render(
      'postgres',
      aggregateRelationOf(on('postgres'), {
        tableName: 'projects',
        tables,
        fields: ['client_tier'],
      })
    )
    expect(relation).toContain('AS client_tier FROM projects_base AS base LEFT JOIN clients AS')
    expect(relation).toEndWith(' AS "projects"')
  })

  test.each([
    ['a masked lookup', { lookupMasks: [{ lookup: 'client_tier' }] }],
    ['no table definitions', { tables: undefined }],
    ['a table with no view', { tableName: 'clients' }],
  ] as const)('keeps the figure on the view for %s', (_label, overrides) => {
    const scope = { tableName: 'projects', tables, fields: ['client_tier'], ...overrides }
    expect(aggregateRelationOf(on('postgres'), scope)).toBeUndefined()
    expect(aggregateRelationOf(on('sqlite'), scope)).toBeUndefined()
  })

  test('a table keyed on other columns than the id reads its figures on the stored rows too', () => {
    const keyed = tables.map((table) =>
      table.name === 'projects'
        ? { ...table, primaryKey: { type: 'composite', fields: ['status', 'client'] } }
        : table
    ) as unknown as readonly Table[]
    const scope = { tableName: 'projects', tables: keyed }
    // Its figure computes the lookup it names, as the view does (parity: crud-read.test.ts)
    const figure = render(
      'sqlite',
      aggregateRelationOf(on('sqlite'), { ...scope, fields: ['client_tier'] })
    )
    expect(figure).toContain(
      'AS client_tier, base.* FROM projects_base AS base LEFT JOIN clients AS'
    )
    // Its plain total names no computed column, and still counts the stored rows
    expect(render('sqlite', aggregateRelationOf(on('sqlite'), scope))).toBe(
      'projects_base AS "projects"'
    )
  })
})
