/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { join } from 'node:path'
import { Database as SqliteDatabase } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import { migrate } from 'drizzle-orm/bun-sqlite/migrator'
import { listRunsHoldingValues, withholdRunInTransaction } from './automation-run-withhold'
import type { PortableDb, PortableTx } from '@/infrastructure/database/drizzle/db'

/** An in-memory SQLite database migrated by the shipped migrations. */
const migratedDatabase = () => {
  const client = new SqliteDatabase(':memory:')
  const orm = drizzle({ client })
  migrate(orm, { migrationsFolder: join(import.meta.dir, '../../../drizzle/sqlite') })
  return { client, db: orm as unknown as PortableDb, tx: orm as unknown as PortableTx }
}

const NOTE = 'Withheld: this automation keeps its run data confidential.'

/** An ended confidential run with one step per output. */
const insertRun = (client: SqliteDatabase, runId: string, outputs: readonly unknown[]) => {
  client.run(
    `INSERT INTO system_automation_runs (id, automation_id, status, confidential, created_at) VALUES (?, 'a1', 'completed', 1, ?)`,
    [runId, Date.now()]
  )
  outputs.forEach((output, index) => {
    client.run(
      `INSERT INTO system_automation_run_steps (id, run_id, action_name, step_index, status, input, output) VALUES (?, ?, ?, ?, 'completed', ?, ?)`,
      [
        `${runId}-${String(index)}`,
        runId,
        `step-${String(index)}`,
        index,
        '{"args":["x"]}',
        JSON.stringify(output),
      ]
    )
  })
}

const outputsOf = (client: SqliteDatabase, runId: string): readonly unknown[] =>
  client
    .query<{ output: string | null }, [string]>(
      'SELECT output FROM system_automation_run_steps WHERE run_id = ? ORDER BY step_index'
    )
    .all(runId)
    .map((row) => (row.output === null ? null : JSON.parse(row.output)))

const COMMAND_OUTPUT = {
  exitCode: 0,
  stdout: 'stored INV-1\n',
  stderr: '',
  stdoutTruncated: false,
  stderrTruncated: false,
  durationMs: 41,
}

describe('withholding a confidential run', () => {
  test("keeps a command step's exit code and duration, and nothing else of any output", async () => {
    const { client, tx } = migratedDatabase()
    insertRun(client, 'run-1', [
      COMMAND_OUTPUT,
      { secret: 'value' },
      { exitCode: 3, durationMs: 9 },
    ])
    await withholdRunInTransaction(tx, { runId: 'run-1', note: NOTE, onlyIfMarked: false })
    expect(outputsOf(client, 'run-1')).toEqual([
      { exitCode: 0, durationMs: 41 },
      null,
      { exitCode: 3, durationMs: 9 },
    ])
    const inputs = client
      .query<{ input: unknown }, []>('SELECT input FROM system_automation_run_steps')
      .all()
    expect(inputs.every((row) => row.input === null)).toBe(true)
  })

  test('the sweep leaves a run whose only kept output is an outline, and finds one holding more', async () => {
    const { client, db, tx } = migratedDatabase()
    insertRun(client, 'run-kept', [COMMAND_OUTPUT])
    await withholdRunInTransaction(tx, { runId: 'run-kept', note: NOTE, onlyIfMarked: false })
    insertRun(client, 'run-holding', [COMMAND_OUTPUT])
    insertRun(client, 'run-near', [{ exitCode: 0, durationMs: 1, extra: 'x' }])
    const found = await listRunsHoldingValues(db, { note: NOTE, limit: 10 })
    expect([...found].toSorted()).toEqual(['run-holding', 'run-near'])
  })

  // The "still holds a value" predicate is total (false, never NULL): an
  // object of exactly two keys that is not an outline is still found.
  test('the sweep finds a run whose step keeps any two-key object that is not an outline', async () => {
    const { client, db } = migratedDatabase()
    client.run(
      `INSERT INTO system_automation_runs (id, automation_id, status, confidential, created_at) VALUES ('run-pair', 'a1', 'completed', 1, ?)`,
      [Date.now()]
    )
    client.run(
      `INSERT INTO system_automation_run_steps (id, run_id, action_name, step_index, status, input, output) VALUES ('run-pair-0', 'run-pair', 'lookup', 0, 'completed', NULL, ?)`,
      [JSON.stringify({ invoice: 'INV-2026-0046', total: 1840 })]
    )
    const found = await listRunsHoldingValues(db, { note: NOTE, limit: 10 })
    expect(found).toEqual(['run-pair'])
  })

  test('the predicate is total over every shape a step may keep', async () => {
    const { client, db } = migratedDatabase()
    const shapes: readonly [string, unknown, boolean][] = [
      ['empty', {}, true],
      ['pair', { invoice: 'INV-2026-0047', total: 12 }, true],
      ['exit-only', { exitCode: 0 }, true],
      ['duration-only', { durationMs: 9 }, false],
      ['outline', { exitCode: 0, durationMs: 9 }, false],
    ]
    for (const [name, output] of shapes) {
      client.run(
        `INSERT INTO system_automation_runs (id, automation_id, status, confidential, created_at) VALUES (?, 'a1', 'completed', 1, ?)`,
        [`run-${name}`, Date.now()]
      )
      client.run(
        `INSERT INTO system_automation_run_steps (id, run_id, action_name, step_index, status, input, output) VALUES (?, ?, 'step', 0, 'completed', NULL, ?)`,
        [`run-${name}-0`, `run-${name}`, JSON.stringify(output)]
      )
    }
    const found = new Set(await listRunsHoldingValues(db, { note: NOTE, limit: 50 }))
    for (const [name, , holds] of shapes) expect(found.has(`run-${name}`), name).toBe(holds)
  })
})
