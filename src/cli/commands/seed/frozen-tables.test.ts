/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Database as SqliteDatabase } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { dialectOf } from '@/infrastructure/database/drizzle/layer'
import { makeSerializedSqliteClient } from '@/infrastructure/database/drizzle/sqlite-serialized-client'
import { generateApprovalLockTriggers } from '@/infrastructure/database/generators/approval-lock-triggers'
import { withinReachOf } from '@/infrastructure/database/table-queries/statement/tenant-relation'
import { frozenTableRefusal, refuseFrozenTables } from './frozen-tables'
import { SeedWriteError } from './write-error'
import type { SeedPlan } from '@/application/use-cases/seed/seed-plan'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'
import type { TenantDatabase } from '@/infrastructure/database/table-queries/statement/tenant-relation'

const REFUSAL =
  "Table 'budget_lines' is awaiting approval, so nothing was seeded. Cancel the run that raised the request, or seed with --mode replace."

/** `contacts` holding one row, `budget_lines` holding two, and `frozen` frozen whole. */
const frozenDesk = (frozen = 'budget_lines', contactRows = 1) => {
  const sqlite = new SqliteDatabase(':memory:')
  sqlite.run('CREATE TABLE contacts (id INTEGER PRIMARY KEY, name TEXT)')
  sqlite.run('CREATE TABLE budget_lines (id INTEGER PRIMARY KEY, label TEXT)')
  sqlite.run(
    'CREATE TABLE system_automation_runs (id TEXT PRIMARY KEY, status TEXT, error TEXT, resume_at INTEGER, resume_cursor TEXT)'
  )
  sqlite.run(
    'CREATE TABLE system_automation_approval_requests (id TEXT, run_id TEXT, status TEXT, record_table TEXT, record_id TEXT, record_lock INTEGER, next_reminder_at INTEGER)'
  )
  sqlite.run(
    'CREATE TABLE system_automation_approval_tables (request_id TEXT, position INTEGER, table_name TEXT, lock INTEGER, freezing INTEGER)'
  )
  if (contactRows > 0) sqlite.run("INSERT INTO contacts VALUES (1, 'Ada')")
  sqlite.run("INSERT INTO budget_lines VALUES (1, 'Rent'), (2, 'Travel')")
  sqlite.run("INSERT INTO system_automation_runs (id, status) VALUES ('r1', 'waiting-approval')")
  sqlite.run(
    "INSERT INTO system_automation_approval_requests VALUES ('a1', 'r1', 'pending', NULL, NULL, 0, NULL)"
  )
  sqlite.run(`INSERT INTO system_automation_approval_tables VALUES ('a1', 0, '${frozen}', 1, 1)`)
  generateApprovalLockTriggers(frozen, frozen, 'sqlite', { record: false, table: true }).forEach(
    (statement) => sqlite.run(statement)
  )
  const database: TenantDatabase = {
    client: makeSerializedSqliteClient(sqlite, {
      logQuery: () => undefined,
    }) as unknown as PortableDb,
    dialect: withinReachOf(dialectOf('sqlite'), NEUTRAL_REACH),
  }
  return { sqlite, database }
}

const plan = (order: readonly string[]): SeedPlan => ({ tables: [], order }) as unknown as SeedPlan

const rowsOf = (sqlite: SqliteDatabase, table: string) =>
  sqlite.query(`SELECT * FROM ${table} ORDER BY id`).all()

describe('refuseFrozenTables', () => {
  test('the refusal names the table and the way out', () => {
    expect(`Error: ${frozenTableRefusal('budget_lines')}`).toBe(`Error: ${REFUSAL}`)
  })

  test('an upsert into contacts then the frozen budget_lines is refused before any write, and both keep exactly their rows', async () => {
    const { sqlite, database } = frozenDesk()
    const before = { contacts: rowsOf(sqlite, 'contacts'), budget: rowsOf(sqlite, 'budget_lines') }
    // Without the check, the lock refuses only at the frozen table's first row.
    expect(() => sqlite.run("INSERT INTO budget_lines VALUES (3, 'Food')")).toThrow()
    const refused = refuseFrozenTables(database, plan(['contacts', 'budget_lines']), 'upsert')
    await expect(refused).rejects.toBeInstanceOf(SeedWriteError)
    await expect(refused).rejects.toThrow(REFUSAL)
    expect(rowsOf(sqlite, 'contacts')).toEqual(before.contacts)
    expect(rowsOf(sqlite, 'budget_lines')).toEqual(before.budget)
  })

  test('if-empty skips a frozen table that holds rows, so it does not refuse the run', async () => {
    const { database } = frozenDesk()
    await expect(
      refuseFrozenTables(database, plan(['contacts', 'budget_lines']), 'if-empty')
    ).resolves.toBeUndefined()
  })

  test('if-empty refuses an empty frozen table it would write, naming it', async () => {
    const { sqlite, database } = frozenDesk('contacts', 0)
    await expect(
      refuseFrozenTables(database, plan(['contacts', 'budget_lines']), 'if-empty')
    ).rejects.toThrow("Table 'contacts' is awaiting approval")
    expect(rowsOf(sqlite, 'contacts')).toEqual([])
  })

  test('--table narrows the plan: a run that does not write the frozen table goes ahead', async () => {
    const { database } = frozenDesk()
    await expect(
      refuseFrozenTables(database, plan(['contacts']), 'upsert')
    ).resolves.toBeUndefined()
  })

  test('replace is never refused here: it ends the freeze of the tables it empties', async () => {
    const { database } = frozenDesk()
    await expect(
      refuseFrozenTables(database, plan(['contacts', 'budget_lines']), 'replace')
    ).resolves.toBeUndefined()
  })

  test('a request no longer waiting freezes nothing', async () => {
    const { sqlite, database } = frozenDesk()
    sqlite.run("UPDATE system_automation_runs SET status = 'cancelled'")
    await expect(
      refuseFrozenTables(database, plan(['contacts', 'budget_lines']), 'upsert')
    ).resolves.toBeUndefined()
  })
})
