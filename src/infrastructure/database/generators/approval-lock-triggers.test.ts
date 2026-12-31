/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Database } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { APPROVAL_LOCK_REFUSAL } from '@/domain/errors/approval-lock-error'
import { approvalLinkLockInstall } from './approval-link-lock-triggers'
import {
  approvalLockInstall,
  approvalLockPlan,
  dropApprovalLockStatements,
  generateApprovalLockTriggers,
  isApprovalLockObjectName,
  listApprovalLockTriggersSql,
} from './approval-lock-triggers'

/** A database holding one contracts table, a run, and a request on contract 1. */
const seeded = (request: { status: string; lock: number; runStatus: string }) => {
  const db = new Database(':memory:')
  db.run('CREATE TABLE contracts (id INTEGER PRIMARY KEY, title TEXT)')
  db.run('CREATE TABLE system_automation_runs (id TEXT PRIMARY KEY, status TEXT)')
  db.run(
    'CREATE TABLE system_automation_approval_requests (id TEXT, run_id TEXT, status TEXT, record_table TEXT, record_id TEXT, record_lock INTEGER)'
  )
  db.run("INSERT INTO contracts VALUES (1, 'Northwind'), (2, 'Globex')")
  db.run('INSERT INTO system_automation_runs VALUES (?, ?)', ['r1', request.runStatus])
  db.run(
    "INSERT INTO system_automation_approval_requests VALUES ('a1', 'r1', ?, 'contracts', '1', ?)",
    [request.status, request.lock]
  )
  generateApprovalLockTriggers('contracts', 'contracts', 'sqlite').forEach((statement) =>
    db.run(statement)
  )
  return db
}

describe('generateApprovalLockTriggers (sqlite)', () => {
  test('a waiting locking request refuses an update and a deletion of its record', () => {
    const db = seeded({ status: 'pending', lock: 1, runStatus: 'waiting-approval' })
    expect(() => db.run("UPDATE contracts SET title = 'x' WHERE id = 1")).toThrow(
      APPROVAL_LOCK_REFUSAL
    )
    expect(() => db.run('DELETE FROM contracts WHERE id = 1')).toThrow(APPROVAL_LOCK_REFUSAL)
    db.run("UPDATE contracts SET title = 'y' WHERE id = 2")
    expect(db.query('SELECT title FROM contracts WHERE id = 2').get()).toEqual({ title: 'y' })
  })

  test('a decided, non-locking, or abandoned request locks nothing', () => {
    for (const request of [
      { status: 'approved', lock: 1, runStatus: 'waiting-approval' },
      { status: 'pending', lock: 0, runStatus: 'waiting-approval' },
      { status: 'pending', lock: 1, runStatus: 'cancelled' },
    ]) {
      const db = seeded(request)
      db.run("UPDATE contracts SET title = 'x' WHERE id = 1")
      expect(db.query('SELECT title FROM contracts WHERE id = 1').get()).toEqual({ title: 'x' })
    }
  })
})

/**
 * A database holding the budget lines, a run, and a request on whole tables
 * naming `budget_lines`, with the lock enforcing `kinds`.
 */
const frozenBudget = (
  request: { status: string; lock: number; runStatus: string },
  kinds = { record: false, table: true }
) => {
  const db = new Database(':memory:')
  db.run('CREATE TABLE budget_lines (id INTEGER PRIMARY KEY, line TEXT)')
  db.run('CREATE TABLE system_automation_runs (id TEXT PRIMARY KEY, status TEXT)')
  db.run(
    'CREATE TABLE system_automation_approval_requests (id TEXT, run_id TEXT, status TEXT, record_table TEXT, record_id TEXT, record_lock INTEGER)'
  )
  db.run(
    'CREATE TABLE system_automation_approval_tables (request_id TEXT, position INTEGER, table_name TEXT, lock INTEGER, freezing INTEGER)'
  )
  db.run("INSERT INTO budget_lines VALUES (1, 'Marketing')")
  db.run('INSERT INTO system_automation_runs VALUES (?, ?)', ['r1', request.runStatus])
  db.run("INSERT INTO system_automation_approval_requests VALUES ('a1', 'r1', ?, NULL, NULL, 0)", [
    request.status,
  ])
  db.run("INSERT INTO system_automation_approval_tables VALUES ('a1', 0, 'budget_lines', ?, ?)", [
    request.lock,
    request.lock,
  ])
  generateApprovalLockTriggers('budget_lines', 'budget_lines', 'sqlite', kinds).forEach(
    (statement) => db.run(statement)
  )
  return db
}

describe('generateApprovalLockTriggers on a frozen table (sqlite)', () => {
  test('a waiting locking table request refuses a new record, a change and a deletion', () => {
    const db = frozenBudget({ status: 'pending', lock: 1, runStatus: 'waiting-approval' })
    expect(() => db.run("INSERT INTO budget_lines VALUES (2, 'Travel')")).toThrow(
      APPROVAL_LOCK_REFUSAL
    )
    expect(() => db.run("UPDATE budget_lines SET line = 'x' WHERE id = 1")).toThrow(
      APPROVAL_LOCK_REFUSAL
    )
    expect(() => db.run('DELETE FROM budget_lines WHERE id = 1')).toThrow(APPROVAL_LOCK_REFUSAL)
  })

  test('a decided, non-locking, or abandoned table request freezes nothing', () => {
    for (const request of [
      { status: 'approved', lock: 1, runStatus: 'waiting-approval' },
      { status: 'pending', lock: 0, runStatus: 'waiting-approval' },
      { status: 'pending', lock: 1, runStatus: 'cancelled' },
    ]) {
      const db = frozenBudget(request)
      db.run("INSERT INTO budget_lines VALUES (2, 'Travel')")
      db.run("UPDATE budget_lines SET line = 'x' WHERE id = 1")
      db.run('DELETE FROM budget_lines WHERE id = 2')
      expect(db.query('SELECT line FROM budget_lines').all()).toEqual([{ line: 'x' }])
    }
  })

  test('a table both record-locked and frozen gets three triggers, the record lock kept', () => {
    const names = approvalLockInstall('budget_lines', 'budget_lines', 'sqlite', {
      record: true,
      table: true,
    }).triggerNames
    expect(names).toEqual([
      expect.stringMatching(/_update$/),
      expect.stringMatching(/_delete$/),
      expect.stringMatching(/_insert$/),
    ])
    const db = frozenBudget(
      { status: 'approved', lock: 1, runStatus: 'waiting-approval' },
      { record: true, table: true }
    )
    db.run("INSERT INTO budget_lines VALUES (2, 'Travel')")
    expect(db.query('SELECT COUNT(*) AS n FROM budget_lines').get()).toEqual({ n: 2 })
  })

  test('the record lock alone keeps its names, whatever the freeze adds elsewhere', () => {
    expect(approvalLockInstall('contracts', 'contracts', 'sqlite')).toEqual(
      approvalLockInstall('contracts', 'contracts', 'sqlite', { record: true, table: false })
    )
    expect(
      approvalLockInstall('contracts', 'contracts', 'sqlite', { record: true, table: true })
        .triggerNames[0]
    ).not.toBe(approvalLockInstall('contracts', 'contracts', 'sqlite').triggerNames[0])
  })
})

describe('generateApprovalLockTriggers (postgres)', () => {
  test('a frozen table refuses an insertion too, and reads OLD only on an existing row', () => {
    const sql = generateApprovalLockTriggers('budget_lines', 'budget_lines', 'postgres', {
      record: true,
      table: true,
    }).join('\n')
    expect(sql).toContain('BEFORE INSERT OR UPDATE OR DELETE ON budget_lines')
    expect(sql).toContain("t.table_name = 'budget_lines'")
    expect(sql).toContain("IF TG_OP <> 'INSERT' THEN")
    expect(sql).toContain("current_setting('sovrium.engine_write', true)")
  })

  test('raises with the approval-lock SQLSTATE before an update or a deletion', () => {
    const sql = generateApprovalLockTriggers('contracts', 'contracts', 'postgres').join('\n')
    expect(sql).toContain("ERRCODE = 'SV423'")
    expect(sql).toContain('BEFORE UPDATE OR DELETE ON contracts')
    expect(sql).toContain("a.record_table = 'contracts'")
  })

  test('an engine write marked on its transaction is not refused', () => {
    const sql = generateApprovalLockTriggers('contracts', 'contracts', 'postgres').join('\n')
    expect(sql).toContain("current_setting('sovrium.engine_write', true)")
  })
})

/** The trigger name stem of a relation's lock. */
const stemOf = (relation: string, tableName = relation) =>
  approvalLockInstall(relation, tableName, 'postgres').triggerNames[0]!

describe('the lock names', () => {
  test('approval_lock_ and 16 hex characters of SHA-256, stable for one relation and body', () => {
    expect(stemOf('contracts')).toMatch(/^approval_lock_[0-9a-f]{16}$/)
    expect(stemOf('contracts')).toBe(stemOf('contracts'))
    expect(approvalLockInstall('contracts', 'contracts', 'sqlite').triggerNames).toEqual([
      expect.stringMatching(/^approval_lock_[0-9a-f]{16}_update$/),
      expect.stringMatching(/^approval_lock_[0-9a-f]{16}_delete$/),
    ])
  })

  test('the name changes with the body: another app table behind one relation is another name', () => {
    expect(stemOf('contracts', 'contracts')).not.toBe(stemOf('contracts', 'deals'))
  })

  test('two relations sharing their first 63 characters get two names, each within 63', () => {
    const stem = 'a'.repeat(63)
    const [one, two] = [stemOf(`${stem}_one`), stemOf(`${stem}_two`)]
    expect(one).not.toBe(two)
    expect(one.length).toBeLessThanOrEqual(63)
    expect(`${one}_update`.length).toBeLessThanOrEqual(63)
  })
})

describe('isApprovalLockObjectName', () => {
  test('matches the lock objects alone, anchored', () => {
    expect(isApprovalLockObjectName('sqlite', 'approval_lock_0123456789abcdef_update')).toBe(true)
    expect(isApprovalLockObjectName('sqlite', 'approval_lock_0123456789abcdef_delete')).toBe(true)
    expect(isApprovalLockObjectName('sqlite', 'approval_lock_0123456789abcdef_insert')).toBe(true)
    expect(isApprovalLockObjectName('postgres', 'approval_lock_0123456789abcdef')).toBe(true)
    for (const name of [
      'trigger_compute_approval_locks_formulas_ins',
      'trigger_compute_approvalxlock_items_formulas_ins',
      'trigger_contracts_approval_lock_update',
      'approval_lock_0123456789abcdef_upsert',
      'xapproval_lock_0123456789abcdef_update',
      'approval_lock_0123456789ABCDEF_update',
    ]) {
      expect(isApprovalLockObjectName('sqlite', name)).toBe(false)
      expect(isApprovalLockObjectName('postgres', name)).toBe(false)
    }
    expect(isApprovalLockObjectName('postgres', 'approval_lock_0123456789abcdef_update')).toBe(
      false
    )
  })
})

describe('reconciling the lock triggers (sqlite)', () => {
  test('the catalogue lists the lock triggers by prefix, which the drop statements remove', () => {
    const db = seeded({ status: 'pending', lock: 1, runStatus: 'waiting-approval' })
    db.run(
      'CREATE TRIGGER trigger_contracts_approval_lock_update BEFORE UPDATE ON contracts BEGIN SELECT 1; END'
    )
    const listed = db.query(listApprovalLockTriggersSql('sqlite')).all() as {
      name: string
      schema: string
    }[]
    expect(listed.map((row) => isApprovalLockObjectName('sqlite', row.name))).toEqual([true, true])
    dropApprovalLockStatements('sqlite', listed).forEach((statement) => db.run(statement))
    expect(db.query(listApprovalLockTriggersSql('sqlite')).all()).toEqual([])
    db.run("UPDATE contracts SET title = 'x' WHERE id = 1")
  })

  test('postgres drops each trigger on its relation, then each lock function', () => {
    const statements = dropApprovalLockStatements(
      'postgres',
      [{ name: 'approval_lock_0123456789abcdef', relation: 'Open Deals', schema: 'public' }],
      [{ name: 'approval_lock_0123456789abcdef', schema: 'public' }]
    )
    expect(statements).toEqual([
      'DROP TRIGGER IF EXISTS approval_lock_0123456789abcdef ON public."Open Deals"',
      'DROP FUNCTION IF EXISTS public.approval_lock_0123456789abcdef()',
    ])
  })

  test('postgres reads functions of the current schema that return a trigger', () => {
    expect(listApprovalLockTriggersSql('postgres')).toContain('current_schema()')
  })
})

describe('approvalLockPlan', () => {
  const contracts = approvalLockInstall('contracts', 'contracts', 'postgres')
  const installed = {
    triggers: [{ name: contracts.triggerNames[0]!, relation: 'contracts', schema: 'public' }],
    functions: [{ name: contracts.functionNames[0]!, schema: 'public' }],
  }

  test('nothing to do when installed equals desired, both empty included', () => {
    expect(approvalLockPlan('postgres', { triggers: [], functions: [] }, [])).toEqual([])
    expect(approvalLockPlan('postgres', installed, [contracts])).toEqual([])
  })

  test('drops the surplus and installs the missing', () => {
    const notes = approvalLockInstall('notes', 'notes', 'postgres')
    expect(approvalLockPlan('postgres', installed, [notes])).toEqual([
      ...dropApprovalLockStatements('postgres', installed.triggers, installed.functions),
      ...notes.statements,
    ])
  })

  test('a lock whose function is gone is installed again', () => {
    expect(approvalLockPlan('postgres', { ...installed, functions: [] }, [contracts])).toEqual(
      contracts.statements
    )
  })
})

/**
 * Contracts linked to clauses, both ways (one link table per side, each
 * mirrored), a run and a request on contract 1: a record lock when `table` is
 * absent, else a freeze of the whole contracts table.
 */
const linkedDesk = (request: { status: string; lock: number; freeze?: boolean }) => {
  const db = new Database(':memory:')
  db.run('CREATE TABLE contracts (id INTEGER PRIMARY KEY, title TEXT)')
  db.run('CREATE TABLE clauses (id INTEGER PRIMARY KEY, heading TEXT)')
  db.run('CREATE TABLE contracts_clauses (contract_id INTEGER, clause_id INTEGER)')
  db.run('CREATE TABLE clauses_contracts (clause_id INTEGER, contract_id INTEGER)')
  db.run('CREATE TABLE system_automation_runs (id TEXT PRIMARY KEY, status TEXT)')
  db.run(
    'CREATE TABLE system_automation_approval_requests (id TEXT, run_id TEXT, status TEXT, record_table TEXT, record_id TEXT, record_lock INTEGER)'
  )
  db.run(
    'CREATE TABLE system_automation_approval_tables (request_id TEXT, table_name TEXT, lock INTEGER)'
  )
  db.run("INSERT INTO contracts VALUES (1, 'Northwind'), (2, 'Globex')")
  db.run("INSERT INTO clauses VALUES (1, 'Liability'), (2, 'Termination')")
  db.run('INSERT INTO contracts_clauses VALUES (1, 1), (2, 1)')
  db.run('INSERT INTO clauses_contracts VALUES (1, 1), (1, 2)')
  db.run("INSERT INTO system_automation_runs VALUES ('r1', 'waiting-approval')")
  const freeze = request.freeze === true
  db.run("INSERT INTO system_automation_approval_requests VALUES ('a1', 'r1', ?, ?, ?, ?)", [
    request.status,
    freeze ? null : 'contracts',
    freeze ? null : '1',
    freeze ? 0 : request.lock,
  ])
  if (freeze) {
    db.run("INSERT INTO system_automation_approval_tables VALUES ('a1', 'contracts', ?)", [
      request.lock,
    ])
  }
  const kinds = { record: !freeze, table: freeze }
  const installs = [
    approvalLinkLockInstall(
      'contracts_clauses',
      [{ tableName: 'contracts', column: 'contract_id', kinds }],
      'sqlite'
    ),
    approvalLinkLockInstall(
      'clauses_contracts',
      [{ tableName: 'contracts', column: 'contract_id', kinds }],
      'sqlite'
    ),
  ]
  installs.flatMap((install) => install.statements).forEach((statement) => db.run(statement))
  return db
}

describe('approvalLinkLockInstall (sqlite)', () => {
  test('linking or unlinking a locked record is refused from either side, another still links', () => {
    const db = linkedDesk({ status: 'pending', lock: 1 })
    expect(() => db.run('INSERT INTO contracts_clauses VALUES (1, 2)')).toThrow(
      APPROVAL_LOCK_REFUSAL
    )
    expect(() => db.run('DELETE FROM contracts_clauses WHERE contract_id = 1')).toThrow(
      APPROVAL_LOCK_REFUSAL
    )
    expect(() => db.run('INSERT INTO clauses_contracts VALUES (2, 1)')).toThrow(
      APPROVAL_LOCK_REFUSAL
    )
    expect(() =>
      db.run('UPDATE clauses_contracts SET contract_id = 1 WHERE contract_id = 2')
    ).toThrow(APPROVAL_LOCK_REFUSAL)
    db.run('INSERT INTO contracts_clauses VALUES (2, 2)')
    db.run('DELETE FROM clauses_contracts WHERE contract_id = 2')
    expect(db.query('SELECT COUNT(*) AS n FROM contracts_clauses').get()).toEqual({ n: 3 })
  })

  test('a frozen table refuses every link of its records, from either side', () => {
    const db = linkedDesk({ status: 'pending', lock: 1, freeze: true })
    expect(() => db.run('INSERT INTO contracts_clauses VALUES (2, 2)')).toThrow(
      APPROVAL_LOCK_REFUSAL
    )
    expect(() => db.run('DELETE FROM clauses_contracts WHERE contract_id = 2')).toThrow(
      APPROVAL_LOCK_REFUSAL
    )
  })

  test('a decided or non-locking request lets links change', () => {
    for (const request of [
      { status: 'approved', lock: 1 },
      { status: 'pending', lock: 0 },
      { status: 'approved', lock: 1, freeze: true },
      { status: 'pending', lock: 0, freeze: true },
    ]) {
      const db = linkedDesk(request)
      db.run('INSERT INTO contracts_clauses VALUES (1, 2)')
      db.run('DELETE FROM clauses_contracts WHERE contract_id = 1')
      expect(db.query('SELECT COUNT(*) AS n FROM contracts_clauses').get()).toEqual({ n: 3 })
    }
  })

  test('the names are lock objects, and change with the ends', () => {
    const kinds = { record: true, table: false }
    const one = approvalLinkLockInstall(
      'contracts_clauses',
      [{ tableName: 'contracts', column: 'contract_id', kinds }],
      'sqlite'
    )
    one.triggerNames.forEach((name) => expect(isApprovalLockObjectName('sqlite', name)).toBe(true))
    const pg = approvalLinkLockInstall(
      'contracts_clauses',
      [{ tableName: 'contracts', column: 'contract_id', kinds }],
      'postgres'
    )
    expect(isApprovalLockObjectName('postgres', pg.triggerNames[0]!)).toBe(true)
    expect(pg.statements.join('\n')).toContain('BEFORE INSERT OR UPDATE OR DELETE')
    expect(pg.statements.join('\n')).toContain("current_setting('sovrium.engine_write', true)")
    const renamed = approvalLinkLockInstall(
      'contracts_clauses',
      [{ tableName: 'agreements', column: 'contract_id', kinds }],
      'sqlite'
    )
    expect(renamed.triggerNames[0]).not.toBe(one.triggerNames[0])
  })
})

/** Departments, and budget lines pointing at one, frozen whole; the key's action is `action`. */
const withDepartments = (action: 'CASCADE' | 'SET NULL') => {
  const db = frozenBudget({ status: 'pending', lock: 1, runStatus: 'waiting-approval' })
  db.run('PRAGMA foreign_keys = ON')
  db.run('CREATE TABLE departments (id INTEGER PRIMARY KEY, name TEXT)')
  db.run("INSERT INTO departments VALUES (1, 'Sales')")
  db.run(
    `CREATE TABLE line_owners (id INTEGER PRIMARY KEY, department_id INTEGER REFERENCES departments(id) ON DELETE ${action})`
  )
  db.run('INSERT INTO line_owners VALUES (1, 1)')
  generateApprovalLockTriggers('line_owners', 'budget_lines', 'sqlite', {
    record: false,
    table: true,
  }).forEach((statement) => db.run(statement))
  return db
}

describe('a cascade reaching a frozen table (sqlite)', () => {
  test.each(['CASCADE', 'SET NULL'] as const)(
    'ON DELETE %s: the parent deletion is refused whole, and nothing is deleted',
    (action) => {
      const db = withDepartments(action)
      expect(() => db.run('DELETE FROM departments WHERE id = 1')).toThrow(APPROVAL_LOCK_REFUSAL)
      expect(db.query('SELECT COUNT(*) AS n FROM departments').get()).toEqual({ n: 1 })
      expect(db.query('SELECT department_id FROM line_owners').get()).toEqual({
        department_id: 1,
      })
    }
  )
})
