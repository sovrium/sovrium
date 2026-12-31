/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  changeLine,
  checkBlocks,
  checkFindingRows,
  configTableRefusalRows,
  contextBlock,
  dryRunBlocks,
  pendingNames,
} from './migrate-report'
import type { MigrationPreflightReport } from '@/infrastructure/database/drizzle/migrate-preflight'
import type { MigrationFolderState } from '@/infrastructure/database/drizzle/migration-folder-state'
import type { TableChange } from '@/infrastructure/database/schema/schema-dry-run'

const state = {
  dialect: 'postgres',
  migrationsFolder: '/srv/app/drizzle',
  isCompiled: false,
  names: ['0000_first', '0001_second'],
  applied: ['0000_first', '0001_second'],
} as unknown as MigrationFolderState

const noFindings = {
  accountCollisions: [],
  oauthClientCollisions: [],
  hashDrift: [],
} as unknown as MigrationPreflightReport

const change = (overrides: Partial<TableChange>): TableChange => ({
  table: 'correspondances',
  kind: 'unchanged',
  statements: [],
  unsimulated: false,
  refusals: [],
  ...overrides,
})

/** Every row a block renders, text and detail alike. */
const rows = (blocks: readonly (readonly { text: string; detail?: readonly string[] }[])[]) =>
  blocks.flatMap((block) => block.flatMap((line) => [line.text, ...(line.detail ?? [])]))

describe('changeLine', () => {
  test('an alter names the relation its statements act on', () => {
    const [line] = changeLine(
      change({
        kind: 'alter',
        relation: 'correspondances_base',
        statements: ['ALTER TABLE correspondances_base ADD COLUMN note TEXT'],
      })
    )
    expect(line?.text).toBe('would alter table correspondances_base (1 statement(s))')
  })

  test('a view rebuild names the view and never prints the base table', () => {
    const lines = changeLine(
      change({
        kind: 'view',
        statements: [
          'DROP VIEW IF EXISTS correspondances',
          'CREATE VIEW … FROM correspondances_base',
        ],
      })
    )
    expect(lines[0]?.text).toBe('would rebuild view correspondances')
    expect(rows([lines]).some((row) => row.includes('correspondances_base'))).toBe(false)
  })

  test('a formula recompute names the table, keeps its rows, and prints its statements', () => {
    const [line] = changeLine(
      change({
        table: 'line_items',
        kind: 'recompute',
        statements: ['UPDATE line_items SET total_due = (subtotal + 5)'],
      })
    )
    expect(line?.text).toBe(
      'would recompute the formulas of table line_items (rows and their modification times kept)'
    )
    expect(line?.detail).toEqual(['UPDATE line_items SET total_due = (subtotal + 5)'])
  })

  test('a drop prints the row count and the real statement', () => {
    const [line] = changeLine(
      change({
        table: 'archived_campaigns',
        kind: 'drop',
        rows: 3,
        statements: ['DROP TABLE archived_campaigns CASCADE'],
      })
    )
    expect(line?.text).toBe('would drop table archived_campaigns (3 rows)')
    expect(line?.detail).toEqual(['DROP TABLE archived_campaigns CASCADE'])
  })

  test('a single row reads "1 row", and an unchanged table prints nothing', () => {
    expect(changeLine(change({ table: 'old', kind: 'drop', rows: 1 }))[0]?.text).toBe(
      'would drop table old (1 row)'
    )
    expect(changeLine(change({}))).toEqual([])
  })

  test('a topology rename names both relations, says the rows are kept, and prints its statements', () => {
    const [line] = changeLine(
      change({
        kind: 'rename',
        from: 'correspondances_base',
        relation: 'correspondances',
        statements: [
          'DROP VIEW IF EXISTS correspondances CASCADE',
          'ALTER TABLE correspondances_base RENAME TO correspondances',
        ],
      })
    )
    expect(line?.text).toBe(
      'would rename table correspondances_base to correspondances (rows kept)'
    )
    expect(line?.detail).toEqual([
      'DROP VIEW IF EXISTS correspondances CASCADE',
      'ALTER TABLE correspondances_base RENAME TO correspondances',
    ])
  })

  test('a rebuild names each field it renames before the rebuild itself', () => {
    const lines = changeLine(
      change({
        ...{ table: 'invoices', relation: 'invoices', kind: 'recreate', unsimulated: true },
        renamedFields: [{ from: 'note', to: 'remark' }],
      })
    )
    expect(lines.map((line) => line.text)).toEqual([
      'would rename field note to remark in table invoices (values kept)',
      'would recreate table invoices and copy its rows (not simulated)',
    ])
  })
})

describe('dryRunBlocks', () => {
  test('a refused drop closes on the refusal, not on an invitation to apply', () => {
    const refused = change({
      table: 'archived_campaigns',
      kind: 'drop',
      rows: 3,
      refusals: ['Refusing to drop table archived_campaigns (3 rows): …'],
    })
    const text = rows(dryRunBlocks(state, [refused]))
    expect(text).toContain('This plan would be refused. Resolve what is named below first.')
    expect(configTableRefusalRows([refused])).toEqual([
      'Refusing to drop table archived_campaigns (3 rows): …',
    ])
    expect(pendingNames(state)).toEqual([])
  })
})

describe('checkFindingRows', () => {
  test('says the version refusal in its own words, on one row, and nothing for a clean report', () => {
    const versionRefusal = 'Sovrium needs PostgreSQL 15 or later, and this server runs 14.12.'
    expect(checkFindingRows({ ...noFindings, versionRefusal })).toEqual([versionRefusal])
    expect(checkFindingRows(noFindings)).toEqual([])
  })
})

describe('checkBlocks', () => {
  test('lists only the declared tables as inspected, and gives no all-clear over a refusal', () => {
    const blocks = checkBlocks(state, noFindings, [
      change({ table: 'programmes' }),
      change({ table: 'correspondances', kind: 'view' }),
      change({ table: 'correspondances', kind: 'rename', from: 'correspondances' }),
      change({ table: 'archived_campaigns', kind: 'drop', rows: 3, refusals: ['refused'] }),
    ])
    const text = rows(blocks)
    const inspected = blocks.flat().find((line) => line.text.startsWith('Config tables inspected'))
    expect(inspected?.text).toBe('Config tables inspected: 1')
    expect(inspected?.detail).toEqual(['programmes'])
    expect(text.some((row) => /Safe to migrate|at the current schema/.test(row))).toBe(false)
  })

  test('with nothing refused, the all-clear still reads as before', () => {
    const text = rows(checkBlocks(state, noFindings, [change({ table: 'programmes' })]))
    expect(text).toContain('No pending migrations. This database is at the current schema.')
    expect(text.some((row) => row.startsWith('Pending config table changes'))).toBe(false)
  })

  test('a pending config-table change is listed as --dry-run lists it, and the database is not called current', () => {
    const altered = change({
      table: 'apps',
      kind: 'alter',
      statements: ['ALTER TABLE apps ALTER COLUMN api_token TYPE TEXT'],
    })
    const text = rows(checkBlocks(state, noFindings, [altered]))
    expect(text).toContain('Pending config table changes: 1')
    expect(text).toContain('would alter table apps (1 statement(s))')
    expect(text).toContain('ALTER TABLE apps ALTER COLUMN api_token TYPE TEXT')
    expect(text).not.toContain('No pending migrations. This database is at the current schema.')
    expect(text).toContain('Safe to migrate.')
  })

  test('a refused config-table change is listed but gives no verdict line', () => {
    const refused = change({ table: 'apps', kind: 'alter', refusals: ['refused'] })
    const text = rows(checkBlocks(state, noFindings, [refused]))
    expect(text).toContain('Pending config table changes: 1')
    expect(text.some((row) => /Safe to migrate|at the current schema/.test(row))).toBe(false)
  })
})

describe('contextBlock', () => {
  test('from source, names the folder the migrations are read from', () => {
    expect(contextBlock(state).map((block) => block.text)).toEqual([
      'Dialect: postgres',
      'Migrations: /srv/app/drizzle',
    ])
  })

  test('from the compiled binary, says the migrations are embedded, never the unpacked folder', () => {
    const compiled = { ...state, migrationsFolder: '/tmp/sovrium-migrations-x1', isCompiled: true }
    const text = contextBlock(compiled).map((block) => block.text)
    expect(text).toContain('Migrations: embedded in this binary')
    expect(text.join('\n')).not.toContain('/tmp/sovrium-migrations-x1')
  })
})
