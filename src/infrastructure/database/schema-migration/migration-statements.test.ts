/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { generateLookupViewSQL } from '../lookup/lookup-view-generators'
import { generateAlterTableStatements, needsTableRecreation } from './migration-statements'
import { planViewTopologyStatements } from './table-operations'
import type { ExistingColumnInfo } from './column-detection'
import type { Table } from '@/domain/models/app/tables'

/**
 * Unit coverage for the two EXPLICIT migrate-path decision signals of the idempotent schema
 * re-initialisation rule (upgrade-path idempotency). An empty ALTER list alone never means
 * "recreate": recreating a table re-creates its named constraints, which already exist on a version
 * upgrade.
 *
 * The end-to-end behavior is covered by `specs/migrations/upgrade-path-idempotency.spec.ts`; these
 * tests isolate the subtle properties E2E cannot easily reach (JSONB key-reorder tolerance and the
 * id-protection decision).
 */
const existingId = (dataType: string): ReadonlyMap<string, ExistingColumnInfo> =>
  new Map([['id', { dataType, isNullable: 'NO', columnDefault: null }]])

describe('needsTableRecreation', () => {
  const protectedIdTable = {
    id: 1,
    name: 'products',
    fields: [{ id: 1, name: 'sku', type: 'single-line-text' }],
  } as unknown as Table

  /** The same table, declaring an explicit `primaryKey.type`. */
  const withDeclaredPk = (type: string): Table =>
    ({ ...protectedIdTable, primaryKey: { type, field: 'id' } }) as unknown as Table

  test('false when the existing id column is already an integer primary key', () => {
    expect(needsTableRecreation(protectedIdTable, existingId('integer'), 'sqlite')).toBe(false)
  })

  test('true when a table declaring no primary-key type has a non-integer id', () => {
    // No `primaryKey` declared ⇒ the default SERIAL id, which `information_schema`
    // reports as `integer`. A live `uuid` genuinely disagrees with the config.
    expect(needsTableRecreation(protectedIdTable, existingId('uuid'), 'sqlite')).toBe(true)
  })

  // The decision is a COMPARISON against the declared primary-key type, not a
  // hardcoded "must be integer" test. A table that asks for a TEXT id —
  // explicitly, or implicitly through `auth.scopeTables` — would otherwise be
  // rebuilt on every migrating boot even though its id is exactly as declared.
  //
  // These two cases are dialect-NEUTRAL (a `text` primary key is TEXT on both
  // engines), so they pin the forwarding of `primaryKey.type` on either engine.
  // The dialect-sensitive types (`uuid`, `bigserial`) are covered per-engine in
  // `column-detection.test.ts`.
  test('false when the live id matches a declared text primary key', () => {
    expect(needsTableRecreation(withDeclaredPk('text'), existingId('text'), 'sqlite')).toBe(false)
  })

  test('true when a declared text primary key is still stored as integer', () => {
    // A REAL drift: the config asks for TEXT and the live column is INTEGER, so
    // the table does need rebuilding.
    expect(needsTableRecreation(withDeclaredPk('text'), existingId('integer'), 'sqlite')).toBe(true)
  })

  test('false when the table declares an explicit id field (id not auto-protected)', () => {
    const explicitId = {
      id: 1,
      name: 'products',
      fields: [{ id: 1, name: 'id', type: 'single-line-text' }],
    } as unknown as Table
    expect(needsTableRecreation(explicitId, existingId('uuid'), 'sqlite')).toBe(false)
  })
})

describe('generateAlterTableStatements — physicalTableName', () => {
  // `correspondances` is view-backed: the statements must ALTER its base table,
  // while every refusal still names the table the operator configured.
  const viewBacked = {
    id: 2,
    name: 'correspondances',
    fields: [
      { id: 1, name: 'label', type: 'single-line-text' },
      {
        id: 3,
        name: 'name_target',
        type: 'lookup',
        relationshipField: 'programme',
        relatedField: 'nom_registre',
      },
      { id: 4, name: 'airtable_created_at', type: 'datetime' },
    ],
  } as unknown as Table

  const baseColumns = new Map<string, ExistingColumnInfo>([
    ['id', { dataType: 'integer', isNullable: 'NO', columnDefault: null }],
    ['label', { dataType: 'text', isNullable: 'YES', columnDefault: null }],
    ['note', { dataType: 'text', isNullable: 'YES', columnDefault: null }],
    ['created_at', { dataType: 'timestamp with time zone', isNullable: 'NO', columnDefault: null }],
    ['updated_at', { dataType: 'timestamp with time zone', isNullable: 'NO', columnDefault: null }],
    [
      'deleted_at',
      { dataType: 'timestamp with time zone', isNullable: 'YES', columnDefault: null },
    ],
  ])

  test('renders every statement against the physical relation it is given', () => {
    const { statements, drops } = generateAlterTableStatements({
      dialect: 'sqlite',
      table: { ...viewBacked, allowDestructive: true } as Table,
      existingColumns: baseColumns,
      tablePrimaryKeyTypes: new Map(),
      physicalTableName: 'correspondances_base',
    })
    expect(statements.length).toBeGreaterThan(0)
    expect(statements.every((s) => s.startsWith('ALTER TABLE correspondances_base '))).toBe(true)
    expect(statements.some((s) => s.includes('ADD COLUMN airtable_created_at'))).toBe(true)
    expect(statements.some((s) => s.includes('DROP COLUMN note'))).toBe(true)
    // Each drop is handed back with its column, as the very statement planned.
    expect(drops.map((drop) => drop.column)).toEqual(['note'])
    expect(drops.every((drop) => statements.includes(drop.statement))).toBe(true)
    // The lookup is computed by the view; it is never planned as a stored column.
    expect(statements.some((s) => s.includes('name_target'))).toBe(false)
  })

  test('defaults to the config name when no physical name is given', () => {
    const { statements } = generateAlterTableStatements({
      dialect: 'sqlite',
      table: { ...viewBacked, allowDestructive: true } as Table,
      existingColumns: baseColumns,
      tablePrimaryKeyTypes: new Map(),
    })
    expect(statements.every((s) => s.startsWith('ALTER TABLE correspondances '))).toBe(true)
  })

  test('a refused column drop names the CONFIG table, not the base table', () => {
    expect(() =>
      generateAlterTableStatements({
        dialect: 'sqlite',
        table: viewBacked,
        existingColumns: baseColumns,
        tablePrimaryKeyTypes: new Map(),
        physicalTableName: 'correspondances_base',
      })
    ).toThrow(/from table 'correspondances' requires confirmation/)
  })
})

describe('generateAlterTableStatements — hand colours', () => {
  const budgets = {
    id: 1,
    name: 'budgets',
    fields: [{ id: 1, name: 'line', type: 'single-line-text' }],
  } as unknown as Table
  const columns = new Map<string, ExistingColumnInfo>([
    ['id', { dataType: 'integer', isNullable: 'NO', columnDefault: null }],
    ['line', { dataType: 'text', isNullable: 'YES', columnDefault: null }],
    ['created_at', { dataType: 'text', isNullable: 'NO', columnDefault: null }],
    ['updated_at', { dataType: 'text', isNullable: 'NO', columnDefault: null }],
    ['deleted_at', { dataType: 'text', isNullable: 'YES', columnDefault: null }],
  ])
  const plan = (table: Table, existing = columns, dialect: 'sqlite' | 'postgres' = 'sqlite') =>
    generateAlterTableStatements({
      dialect,
      table,
      existingColumns: existing,
      tablePrimaryKeyTypes: new Map(),
    }).statements

  test('a table that does not keep colours gains no column', () => {
    expect(plan(budgets).some((s) => s.includes('_cell_colors'))).toBe(false)
  })

  test('a table that starts keeping colours gains their column, TEXT or JSONB', () => {
    const keeping = { ...budgets, cellColors: true } as Table
    expect(plan(keeping)).toContain('ALTER TABLE budgets ADD COLUMN _cell_colors TEXT')
    expect(plan(keeping, columns, 'postgres')).toContain(
      'ALTER TABLE budgets ADD COLUMN _cell_colors JSONB'
    )
  })

  test('the column is neither added twice nor dropped once the key is removed', () => {
    const withColumn = new Map([
      ...columns,
      ['_cell_colors', { dataType: 'text', isNullable: 'YES', columnDefault: null }] as const,
    ])
    expect(plan({ ...budgets, cellColors: true } as Table, withColumn)).toEqual([])
    expect(plan({ ...budgets, allowDestructive: true } as Table, withColumn)).toEqual([])
  })
})

describe('generateAlterTableStatements — sheet summaries', () => {
  const budgets = {
    id: 1,
    name: 'budgets',
    fields: [
      { id: 1, name: 'title', type: 'single-line-text' },
      { id: 2, name: 'workbook', type: 'sheet' },
    ],
  } as unknown as Table
  const columns = new Map<string, ExistingColumnInfo>([
    ['id', { dataType: 'integer', isNullable: 'NO', columnDefault: null }],
    ['title', { dataType: 'text', isNullable: 'YES', columnDefault: null }],
    ['workbook', { dataType: 'text', isNullable: 'YES', columnDefault: null }],
    ['created_at', { dataType: 'text', isNullable: 'NO', columnDefault: null }],
    ['updated_at', { dataType: 'text', isNullable: 'NO', columnDefault: null }],
    ['deleted_at', { dataType: 'text', isNullable: 'YES', columnDefault: null }],
  ])
  const plan = (existing = columns, dialect: 'sqlite' | 'postgres' = 'sqlite') =>
    generateAlterTableStatements({
      dialect,
      table: budgets,
      existingColumns: existing,
      tablePrimaryKeyTypes: new Map(),
    }).statements

  test('a table holding a sheet gains the summaries column once, TEXT or JSONB', () => {
    expect(plan()).toContain('ALTER TABLE budgets ADD COLUMN _sheet_summaries TEXT')
    expect(plan(columns, 'postgres')).toContain(
      'ALTER TABLE budgets ADD COLUMN _sheet_summaries JSONB'
    )
    const withColumn = new Map([
      ...columns,
      ['_sheet_summaries', { dataType: 'text', isNullable: 'YES', columnDefault: null }] as const,
    ])
    expect(plan(withColumn)).toEqual([])
  })
})

describe('hand colours on a table read through a lookup view (PostgreSQL)', () => {
  const vendors = {
    id: 2,
    name: 'vendors',
    fields: [{ id: 1, name: 'company', type: 'single-line-text' }],
  } as unknown as Table
  const budgets = {
    id: 1,
    name: 'budgets',
    cellColors: true,
    fields: [
      { id: 1, name: 'line', type: 'single-line-text' },
      { id: 2, name: 'vendor', type: 'relationship', relatedTable: 'vendors' },
      {
        id: 3,
        name: 'vendor_name',
        type: 'lookup',
        relationshipField: 'vendor',
        relatedField: 'company',
      },
    ],
  } as unknown as Table
  const baseColumns = new Map<string, ExistingColumnInfo>([
    ['id', { dataType: 'integer', isNullable: 'NO', columnDefault: null }],
    ['line', { dataType: 'text', isNullable: 'YES', columnDefault: null }],
    ['vendor', { dataType: 'integer', isNullable: 'YES', columnDefault: null }],
    ['created_at', { dataType: 'timestamp with time zone', isNullable: 'NO', columnDefault: null }],
    ['updated_at', { dataType: 'timestamp with time zone', isNullable: 'NO', columnDefault: null }],
    [
      'deleted_at',
      { dataType: 'timestamp with time zone', isNullable: 'YES', columnDefault: null },
    ],
  ])

  test('the view is dropped before the base table changes, the column is added to the base, and the rebuilt view reads it with the lookup', () => {
    const live = { tables: new Set(['budgets_base', 'vendors']), views: new Set(['budgets']) }
    expect(
      planViewTopologyStatements([budgets, vendors], { ...live, dialect: 'postgres' })
    ).toEqual(['DROP VIEW IF EXISTS budgets CASCADE'])
    const added = generateAlterTableStatements({
      dialect: 'postgres',
      table: budgets,
      existingColumns: baseColumns,
      tablePrimaryKeyTypes: new Map(),
      physicalTableName: 'budgets_base',
    }).statements
    expect(added).toContain('ALTER TABLE budgets_base ADD COLUMN _cell_colors JSONB')
    const view = generateLookupViewSQL(budgets, [budgets, vendors], 'postgres')
    expect(view).toStartWith('CREATE OR REPLACE VIEW budgets AS')
    // Every base column, the new one included, then the lookup computed as before.
    expect(view).toContain('FROM budgets_base AS base')
    expect(view).toContain('base.*')
    expect(view).toContain('AS vendor_name')
  })
})
