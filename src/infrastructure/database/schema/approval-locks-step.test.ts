/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Database } from 'bun:sqlite'
import { afterEach, describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { generateSqliteFormulaTriggers } from '../formula/formula-trigger-generators'
import { isApprovalLockObjectName } from '../generators/approval-lock-triggers'
import { sqliteTransactionLike } from '../sql/dialect-ddl'
import { reconcileApprovalLocks, reconcileApprovalLocksAtBoot } from './approval-locks-step'
import type { App } from '@/domain/models/app'
import type { Fields } from '@/domain/models/app/tables/fields'

const review = (table: string) => ({
  name: `review-${table}`,
  trigger: { type: 'manual' },
  actions: [
    {
      name: 'review',
      type: 'approval',
      operator: 'request',
      props: { approvers: 'all-admins', record: { table, id: '{{trigger.data.id}}', lock: true } },
    },
  ],
})

const appLocking = (...tables: readonly string[]) =>
  ({
    name: 'desk',
    tables: [
      { id: 1, name: 'contracts', fields: [] },
      { id: 2, name: 'notes', fields: [] },
      { id: 3, name: 'approval_locks', fields: [] },
      { id: 4, name: 'approvalxlock_items', fields: [] },
    ],
    automations: tables.map(review),
  }) as unknown as App

/** A formula the database computes in a trigger (it reads the clock). */
const stampFields = [
  { id: 1, name: 'title', type: 'single-line-text' },
  { id: 2, name: 'stamp', type: 'formula', formula: 'CURRENT_DATE', resultType: 'date' },
] as unknown as readonly Fields[number][]

/** Every trigger of the database, as `relation:name`, sorted. */
const allTriggers = (db: Database) =>
  (
    db
      .query("SELECT name, tbl_name AS relation FROM sqlite_master WHERE type = 'trigger'")
      .all() as { name: string; relation: string }[]
  )
    .map((row) => `${row.relation}:${row.name}`)
    .toSorted()

/** The relation of every lock trigger, sorted. */
const lockTriggers = (db: Database) =>
  (
    db
      .query("SELECT name, tbl_name AS relation FROM sqlite_master WHERE type = 'trigger'")
      .all() as { name: string; relation: string }[]
  )
    .filter((row) => isApprovalLockObjectName('sqlite', row.name))
    .map((row) => row.relation)
    .toSorted()

/** The tables, and a formula's triggers on the two whose names look like the lock's. */
const prepare = (db: Database) => {
  db.run('CREATE TABLE contracts (id INTEGER PRIMARY KEY, title TEXT)')
  db.run('CREATE TABLE notes (id INTEGER PRIMARY KEY, body TEXT)')
  for (const table of ['approval_locks', 'approvalxlock_items']) {
    db.run(`CREATE TABLE ${table} (id INTEGER PRIMARY KEY, title TEXT, stamp TEXT)`)
    generateSqliteFormulaTriggers(table, stampFields).forEach((statement) => db.run(statement))
  }
  return db
}

const FORMULA_TRIGGERS = [
  'approval_locks:trigger_compute_approval_locks_formulas_ins',
  'approval_locks:trigger_compute_approval_locks_formulas_upd',
  'approvalxlock_items:trigger_compute_approvalxlock_items_formulas_ins',
  'approvalxlock_items:trigger_compute_approvalxlock_items_formulas_upd',
]

const reconcile = (db: Database, app: App) =>
  Effect.runPromise(reconcileApprovalLocks(sqliteTransactionLike(db), app))

describe('reconcileApprovalLocks', () => {
  test('locks exactly the tables a locking request names', async () => {
    const db = prepare(new Database(':memory:'))
    await reconcile(db, appLocking('contracts', 'contracts'))
    expect(lockTriggers(db)).toEqual(['contracts', 'contracts'])
  })

  test('is idempotent, and drops the lock of a table no request names any more', async () => {
    const db = prepare(new Database(':memory:'))
    await reconcile(db, appLocking('contracts'))
    await reconcile(db, appLocking('contracts'))
    expect(lockTriggers(db)).toEqual(['contracts', 'contracts'])
    await reconcile(db, appLocking('notes'))
    expect(lockTriggers(db)).toEqual(['notes', 'notes'])
    await reconcile(db, appLocking())
    expect(lockTriggers(db)).toEqual([])
  })

  test('a table whose name looks like the lock keeps every one of its own triggers', async () => {
    const db = prepare(new Database(':memory:'))
    await reconcile(db, appLocking('contracts'))
    await reconcile(db, appLocking('approval_locks'))
    await reconcile(db, appLocking())
    expect(allTriggers(db)).toEqual(FORMULA_TRIGGERS)
  })

  test('a lock on a table named approval_locks sits beside its formula triggers', async () => {
    const db = prepare(new Database(':memory:'))
    await reconcile(db, appLocking('approval_locks'))
    expect(lockTriggers(db)).toEqual(['approval_locks', 'approval_locks'])
    expect(allTriggers(db).filter((row) => row.includes('formulas'))).toEqual(FORMULA_TRIGGERS)
  })
})

describe('reconcileApprovalLocksAtBoot', () => {
  const directories: string[] = []
  afterEach(() => {
    directories.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true }))
  })

  /** A file database, prepared, a watch over it from this connection, and a boot. */
  const fileDatabase = () => {
    const dir = mkdtempSync(join(tmpdir(), 'sovrium-approval-locks-'))
    directories.push(dir)
    const path = join(dir, 'app.db')
    const db = new Database(path)
    // The journal mode every runtime connection sets: switching it is a write of its own.
    db.exec('PRAGMA journal_mode = WAL')
    prepare(db)
    const watch = () => ({
      // Moves when another connection commits any change, DDL or rows.
      data: (db.query('PRAGMA data_version').get() as { data_version: number }).data_version,
      schema: (db.query('PRAGMA schema_version').get() as { schema_version: number })
        .schema_version,
    })
    const boot = (app: App) =>
      Effect.runPromise(reconcileApprovalLocksAtBoot({ dialect: 'sqlite', path }, app))
    return { db, watch, boot }
  }

  test('an app with no locking request writes nothing', async () => {
    const { watch, boot } = fileDatabase()
    const before = watch()
    await boot(appLocking())
    await boot(appLocking())
    expect(watch()).toEqual(before)
  })

  test('an unchanged app with locks makes no DDL and no write on its second boot', async () => {
    const { db, watch, boot } = fileDatabase()
    await boot(appLocking('contracts'))
    expect(lockTriggers(db)).toEqual(['contracts', 'contracts'])
    const before = watch()
    await boot(appLocking('contracts'))
    expect(watch()).toEqual(before)
  })

  test('a changed set converges, and the formula triggers stay', async () => {
    const { db, boot } = fileDatabase()
    await boot(appLocking('contracts'))
    await boot(appLocking('notes', 'approval_locks'))
    expect(lockTriggers(db)).toEqual(['approval_locks', 'approval_locks', 'notes', 'notes'])
    await boot(appLocking())
    expect(lockTriggers(db)).toEqual([])
    expect(allTriggers(db)).toEqual(FORMULA_TRIGGERS)
  })
})
