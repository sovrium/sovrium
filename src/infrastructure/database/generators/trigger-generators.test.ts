/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Database } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { APPROVAL_LOCK_REFUSAL } from '@/domain/errors/approval-lock-error'
import { buildTablePrimaryKeyTypesMap } from '../table-operations/column-generators'
import { generateCreateTableSQL } from '../table-operations/create-table-sql'
import { generateApprovalLockTriggers } from './approval-lock-triggers'
import { generateAutonumberTriggers, generateUpdatedAtTriggers } from './trigger-generators'
import type { Table } from '@/domain/models/app/tables'

// The DDL and the trigger generator below are both asked for SQLite.

const deployments = {
  id: 1,
  name: 'deployments',
  fields: [
    { id: 1, name: 'app_slug', type: 'single-line-text', required: true },
    { id: 2, name: 'revision', type: 'autonumber' },
  ],
} as unknown as Table

const openDeployments = (): Database => {
  const db = new Database(':memory:')
  db.run(
    generateCreateTableSQL(deployments, {
      dialect: 'sqlite',
      tablePrimaryKeyTypes: buildTablePrimaryKeyTypesMap([deployments]),
      hasAuthConfig: false,
    })
  )
  generateAutonumberTriggers(deployments, 'sqlite').forEach((statement) => db.run(statement))
  return db
}

const revisions = (db: Database): readonly number[] =>
  db
    .query<{ revision: number }, []>('SELECT revision FROM deployments ORDER BY id')
    .all()
    .map((row) => row.revision)

describe('generateAutonumberTriggers on SQLite', () => {
  test('numbers rows from 1 when the insert leaves the autonumber empty', () => {
    const db = openDeployments()
    db.run("INSERT INTO deployments (app_slug) VALUES ('billing-portal')")
    db.run("INSERT INTO deployments (app_slug) VALUES ('billing-portal')")
    expect(revisions(db)).toEqual([1, 2])
  })

  test('numbers every row of a multi-row insert', () => {
    const db = openDeployments()
    db.run("INSERT INTO deployments (app_slug) VALUES ('a'), ('b'), ('c')")
    expect(revisions(db)).toEqual([1, 2, 3])
  })

  test('keeps a number the insert names and continues after it', () => {
    const db = openDeployments()
    db.run("INSERT INTO deployments (app_slug, revision) VALUES ('a', 40)")
    db.run("INSERT INTO deployments (app_slug) VALUES ('b')")
    expect(revisions(db)).toEqual([40, 41])
  })

  test('emits nothing for a table without an autonumber', () => {
    const plain = { ...deployments, fields: [deployments.fields[0]] } as unknown as Table
    expect(generateAutonumberTriggers(plain, 'sqlite')).toEqual([])
  })
})

describe('generateUpdatedAtTriggers — hand colours', () => {
  const table = {
    id: 1,
    name: 'budgets',
    fields: [{ id: 1, name: 'line', type: 'single-line-text' }],
  } as unknown as Table

  test('a table keeping no colours keeps the trigger it always had', () => {
    const triggers = [
      ...generateUpdatedAtTriggers(table, 'sqlite'),
      ...generateUpdatedAtTriggers(table, 'postgres'),
    ]
    expect(triggers.some((statement) => statement.includes('_cell_colors'))).toBe(false)
  })

  test('a colour-only write leaves the update stamp alone, on both engines', () => {
    const keeping = { ...table, cellColors: true } as Table
    expect(generateUpdatedAtTriggers(keeping, 'sqlite').join('\n')).toContain(
      'WHEN NEW._cell_colors IS OLD._cell_colors'
    )
    expect(generateUpdatedAtTriggers(keeping, 'postgres').join('\n')).toContain(
      "IF NOT (TG_OP = 'UPDATE' AND NEW._cell_colors IS DISTINCT FROM OLD._cell_colors) THEN"
    )
  })

  test('on SQLite, a colour write keeps updated_at and a field write moves it', () => {
    const keeping = { ...table, cellColors: true } as Table
    const db = new Database(':memory:')
    db.run(
      generateCreateTableSQL(keeping, {
        dialect: 'sqlite',
        tablePrimaryKeyTypes: buildTablePrimaryKeyTypesMap([keeping]),
      })
    )
    generateUpdatedAtTriggers(keeping, 'sqlite').forEach((statement) => db.run(statement))
    db.run(
      "INSERT INTO budgets (id, line, updated_at) VALUES (1, 'Venue', '2020-01-01T00:00:00.000Z')"
    )
    const stamp = () =>
      (db.query('SELECT updated_at FROM budgets WHERE id = 1').get() as { updated_at: string })
        .updated_at
    db.run(`UPDATE budgets SET _cell_colors = '{"line":"#fde68a"}' WHERE id = 1`)
    expect(stamp()).toBe('2020-01-01T00:00:00.000Z')
    db.run("UPDATE budgets SET line = 'Hall' WHERE id = 1")
    expect(stamp()).not.toBe('2020-01-01T00:00:00.000Z')
    db.close()
  })

  test('on SQLite, a date-dependency move of a coloured record still moves updated_at', () => {
    const planned = {
      id: 2,
      name: 'tasks',
      cellColors: true,
      fields: [
        { id: 1, name: 'starts', type: 'date' },
        { id: 2, name: 'ends', type: 'date' },
      ],
    } as unknown as Table
    const db = new Database(':memory:')
    db.run(
      generateCreateTableSQL(planned, {
        dialect: 'sqlite',
        tablePrimaryKeyTypes: buildTablePrimaryKeyTypesMap([planned]),
      })
    )
    generateUpdatedAtTriggers(planned, 'sqlite').forEach((statement) => db.run(statement))
    db.run(
      `INSERT INTO tasks (id, starts, ends, _cell_colors, updated_at)
       VALUES (1, '2026-01-05', '2026-01-09', '{"ends":"#fde68a"}', '2020-01-01T00:00:00.000Z')`
    )
    // The move writes the two dates, as `updateRecordVia` does, and leaves the colours as they are.
    db.run("UPDATE tasks SET starts = '2026-01-12', ends = '2026-01-16' WHERE id = 1")
    const row = db.query('SELECT updated_at, _cell_colors FROM tasks WHERE id = 1').get() as {
      updated_at: string
      _cell_colors: string
    }
    expect(row.updated_at).not.toBe('2020-01-01T00:00:00.000Z')
    expect(row._cell_colors).toBe('{"ends":"#fde68a"}')
    db.close()
  })

  test('on PostgreSQL, the stamp is skipped only when the colour column is what changed', () => {
    const keeping = { ...table, cellColors: true } as Table
    const fn = generateUpdatedAtTriggers(keeping, 'postgres')[0] ?? ''
    // A move changes dates and not the colours: the condition is false and the stamps run.
    expect(fn).toMatch(
      /IF NOT \(TG_OP = 'UPDATE' AND NEW\._cell_colors IS DISTINCT FROM OLD\._cell_colors\) THEN\s+NEW\.updated_at = CURRENT_TIMESTAMP;\s+END IF;/
    )
  })
})

describe('a table keeping cell colours and frozen by an approval request (SQLite)', () => {
  const keeping = {
    id: 1,
    name: 'budgets',
    cellColors: true,
    fields: [{ id: 1, name: 'line', type: 'single-line-text' }],
  } as unknown as Table

  /** The table with both trigger sets the boot installs, the lock last, and one request naming it. */
  const frozenColouredBudgets = (requestStatus: string) => {
    const db = new Database(':memory:')
    db.run(
      generateCreateTableSQL(keeping, {
        dialect: 'sqlite',
        tablePrimaryKeyTypes: buildTablePrimaryKeyTypesMap([keeping]),
      })
    )
    db.run('CREATE TABLE system_automation_runs (id TEXT PRIMARY KEY, status TEXT)')
    db.run(
      'CREATE TABLE system_automation_approval_requests (id TEXT, run_id TEXT, status TEXT, record_table TEXT, record_id TEXT, record_lock INTEGER)'
    )
    db.run(
      'CREATE TABLE system_automation_approval_tables (request_id TEXT, position INTEGER, table_name TEXT, lock INTEGER, freezing INTEGER)'
    )
    db.run(
      "INSERT INTO budgets (id, line, updated_at) VALUES (1, 'Venue', '2020-01-01T00:00:00.000Z')"
    )
    db.run("INSERT INTO system_automation_runs VALUES ('r1', 'waiting-approval')")
    db.run('INSERT INTO system_automation_approval_requests VALUES (?, ?, ?, NULL, NULL, 0)', [
      'a1',
      'r1',
      requestStatus,
    ])
    db.run("INSERT INTO system_automation_approval_tables VALUES ('a1', 0, 'budgets', 1, 1)")
    const statements = [
      ...generateUpdatedAtTriggers(keeping, 'sqlite'),
      ...generateApprovalLockTriggers('budgets', 'budgets', 'sqlite', {
        record: true,
        table: true,
      }),
    ]
    statements.forEach((statement) => db.run(statement))
    return { db, statements }
  }

  test('both trigger sets stand side by side: the colour stamp skip and the lock', () => {
    const { statements } = frozenColouredBudgets('pending')
    expect(statements.join('\n')).toContain('WHEN NEW._cell_colors IS OLD._cell_colors')
    expect(statements.filter((s) => /^CREATE TRIGGER \W?approval_lock_/.test(s))).toHaveLength(3)
  })

  test('a frozen table refuses a colour-only write, a field write and a new record', () => {
    const { db } = frozenColouredBudgets('pending')
    expect(() =>
      db.run(`UPDATE budgets SET _cell_colors = '{"line":"#fde68a"}' WHERE id = 1`)
    ).toThrow(APPROVAL_LOCK_REFUSAL)
    expect(() => db.run("UPDATE budgets SET line = 'Hall' WHERE id = 1")).toThrow(
      APPROVAL_LOCK_REFUSAL
    )
    expect(() => db.run("INSERT INTO budgets (id, line) VALUES (2, 'Travel')")).toThrow(
      APPROVAL_LOCK_REFUSAL
    )
    expect(db.query('SELECT _cell_colors FROM budgets WHERE id = 1').get()).toEqual({
      _cell_colors: null,
    })
    db.close()
  })

  test('once the request is decided, a colour-only write is stored and leaves updated_at alone', () => {
    const { db } = frozenColouredBudgets('approved')
    db.run(`UPDATE budgets SET _cell_colors = '{"line":"#fde68a"}' WHERE id = 1`)
    expect(db.query('SELECT _cell_colors, updated_at FROM budgets WHERE id = 1').get()).toEqual({
      _cell_colors: '{"line":"#fde68a"}',
      updated_at: '2020-01-01T00:00:00.000Z',
    })
    db.close()
  })
})
