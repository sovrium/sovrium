/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readFileSync } from 'node:fs'
import { Database } from 'bun:sqlite'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import { dialectOf } from './drizzle/layer'
import { scrubLegacyRuns } from './legacy-run-scrub'
import type { App } from '@/domain/models/app'
import type { PortableDb } from '@/infrastructure/database'

/**
 * The first start after the upgrade scrubs, once, every run recorded before
 * runs kept the records they read — when it read stored records — and leaves
 * the others as they were. No E2E can build a pre-upgrade database, so the
 * migration's markers are seeded here by hand.
 */

let priorDatabaseUrl: string | undefined

beforeAll(() => {
  priorDatabaseUrl = process.env.DATABASE_URL
  delete process.env.DATABASE_URL
})

afterAll(() => {
  if (priorDatabaseUrl === undefined) delete process.env.DATABASE_URL
  else process.env.DATABASE_URL = priorDatabaseUrl
})

const app = {
  name: 'front-desk',
  tables: [{ id: 1, name: 'notes', fields: [{ id: 1, name: 'body', type: 'single-line-text' }] }],
  automations: [
    {
      name: 'note-intake',
      triggers: [{ type: 'record', table: 'notes', events: ['create'] }],
      actions: [{ name: 'echo', type: 'data', operator: 'set', props: { value: 'x' } }],
    },
    {
      name: 'notify',
      triggers: [{ type: 'webhook', method: 'POST' }],
      actions: [{ name: 'mail', type: 'email', operator: 'send', props: {} }],
    },
  ],
} as unknown as App

/**
 * A pre-upgrade store: three runs the migration marked — one of them waiting
 * for an approval — and one recorded after it.
 */
const preUpgradeStore = () => {
  const sqlite = new Database(':memory:')
  const statements = [
    'CREATE TABLE system_automation_definitions (id TEXT PRIMARY KEY, name TEXT)',
    'CREATE TABLE system_automation_runs (id TEXT PRIMARY KEY, automation_id TEXT, status TEXT, trigger_data TEXT, error TEXT, values_erased_at INTEGER, resume_at INTEGER, resume_cursor TEXT, files_ledger TEXT, handed_values TEXT, write_mark TEXT)',
    'CREATE TABLE system_automation_run_steps (run_id TEXT, action_name TEXT, step_index INTEGER, status TEXT, input TEXT, output TEXT, error TEXT, logs TEXT, reads TEXT)',
    'CREATE TABLE system_automation_run_refs (run_id TEXT, table_name TEXT, record_id TEXT)',
    'CREATE TABLE system_automation_run_writes (run_id TEXT, seq INTEGER, previous TEXT)',
    "CREATE TABLE system_automation_approval_requests (run_id TEXT, message TEXT, status TEXT DEFAULT 'pending', responded_at INTEGER, next_reminder_at INTEGER)",
    'CREATE TABLE system__admin_search_index (type TEXT, entity_id TEXT, body TEXT)',
    "INSERT INTO system_automation_definitions VALUES ('d1', 'note-intake'), ('d2', 'notify')",
    `INSERT INTO system_automation_runs (id, automation_id, status, trigger_data, error, values_erased_at) VALUES
       ('captured', 'd1', 'failed', '{"record":{"id":"1","body":"Reachable on 07700 900461"}}', 'refused Reachable', NULL),
       ('mailed', 'd2', 'completed', '{"to":"desk@example.com"}', NULL, NULL),
       ('paused', 'd1', 'waiting-approval', '{"record":{"id":"3","body":"Side gate"}}', NULL, NULL),
       ('recent', 'd1', 'completed', '{"record":{"id":"2","body":"Front door"}}', NULL, NULL)`,
    `INSERT INTO system_automation_run_steps VALUES
       ('captured', 'echo', 0, 'completed', '{"value":"x"}', '{"value":"Reachable"}', NULL, NULL, NULL),
       ('mailed', 'mail', 0, 'completed', '{}', '{"sent":true}', NULL, NULL, NULL),
       ('paused', 'echo', 0, 'completed', '{}', '{"value":"Side gate"}', NULL, NULL, NULL),
       ('recent', 'echo', 0, 'completed', '{}', '{"value":"Front door"}', NULL, NULL, NULL)`,
    "INSERT INTO system_automation_run_refs VALUES ('captured', '', ''), ('mailed', '', ''), ('paused', '', ''), ('recent', 'notes', '2')",
    "INSERT INTO system_automation_approval_requests (run_id, message) VALUES ('captured', 'Let Reachable in?')",
    "INSERT INTO system__admin_search_index VALUES ('run', 'captured', 'refused Reachable'), ('run', 'mailed', '')",
    // Later migrations' columns, as the upgrade adds them.
    'ALTER TABLE system_automation_run_steps ADD nested TEXT',
    'ALTER TABLE system_automation_run_steps ADD client_error TEXT',
    ...['agent_run_id', 'action_payload', 'execution', 'approvers'].map(
      (column) => `ALTER TABLE system_automation_approval_requests ADD ${column} TEXT`
    ),
  ]
  statements.forEach((statement) => sqlite.run(statement))
  return { sqlite, database: drizzle({ client: sqlite }) as unknown as PortableDb }
}

describe('scrubLegacyRuns', () => {
  test('scrubs a marked run that read stored records, and only it', async () => {
    const { sqlite, database } = preUpgradeStore()
    expect(await scrubLegacyRuns(app, { client: database, dialect: dialectOf('sqlite') })).toBe(1)
    const runs = sqlite
      .query(
        'SELECT id, trigger_data, error, values_erased_at FROM system_automation_runs ORDER BY id'
      )
      .all() as { id: string; trigger_data: string | null; values_erased_at: number | null }[]
    const captured = runs.find((run) => run.id === 'captured')
    expect(captured?.trigger_data).toBeNull()
    expect(captured?.values_erased_at).toEqual(expect.any(Number))
    expect(runs.find((run) => run.id === 'mailed')?.trigger_data).toContain('desk@example.com')
    expect(runs.find((run) => run.id === 'recent')?.values_erased_at).toBeNull()
    const steps = sqlite
      .query(
        "SELECT action_name, status, output FROM system_automation_run_steps WHERE run_id = 'captured'"
      )
      .all()
    expect(steps).toEqual([{ action_name: 'echo', status: 'completed', output: null }])
    expect(sqlite.query('SELECT message FROM system_automation_approval_requests').all()).toEqual([
      { message: null },
    ])
    expect(
      sqlite.query('SELECT entity_id FROM system__admin_search_index ORDER BY entity_id').all()
    ).toEqual([{ entity_id: 'mailed' }])
    sqlite.close()
  })

  test('consumes the markers, so a second start scrubs nothing', async () => {
    const { sqlite, database } = preUpgradeStore()
    await scrubLegacyRuns(app, { client: database, dialect: dialectOf('sqlite') })
    expect(await scrubLegacyRuns(app, { client: database, dialect: dialectOf('sqlite') })).toBe(0)
    expect(
      sqlite.query("SELECT run_id FROM system_automation_run_refs WHERE table_name = ''").all()
    ).toEqual([{ run_id: 'paused' }])
    expect(
      sqlite.query("SELECT run_id FROM system_automation_run_refs WHERE table_name <> ''").all()
    ).toEqual([{ run_id: 'recent' }])
    sqlite.close()
  })

  test('leaves a run that has not ended whole until a start after it ends', async () => {
    const { sqlite, database } = preUpgradeStore()
    await scrubLegacyRuns(app, { client: database, dialect: dialectOf('sqlite') })
    const pausedTrigger = () =>
      (
        sqlite
          .query("SELECT trigger_data FROM system_automation_runs WHERE id = 'paused'")
          .get() as {
          trigger_data: string | null
        }
      ).trigger_data
    expect(pausedTrigger()).toContain('Side gate')
    sqlite.run("UPDATE system_automation_runs SET status = 'completed' WHERE id = 'paused'")
    expect(await scrubLegacyRuns(app, { client: database, dialect: dialectOf('sqlite') })).toBe(1)
    expect(pausedTrigger()).toBeNull()
    sqlite.close()
  })
})

describe('the migration that adds run refs', () => {
  test('marks every run recorded before it, and none after', () => {
    const sqlite = new Database(':memory:')
    sqlite.run('CREATE TABLE system_automation_runs (id TEXT PRIMARY KEY, automation_id TEXT)')
    sqlite.run("INSERT INTO system_automation_runs VALUES ('before-1', 'd'), ('before-2', 'd')")
    const migration = readFileSync(
      new URL(
        '../../../drizzle/sqlite/20261004202528_narrow_meteorite/migration.sql',
        import.meta.url
      ),
      'utf8'
    )
    migration
      .split('--> statement-breakpoint')
      .map((statement) => statement.trim())
      .filter((statement) => statement.length > 0)
      .forEach((statement) => sqlite.run(statement))
    sqlite.run("INSERT INTO system_automation_runs VALUES ('after', 'd', NULL)")
    expect(
      sqlite
        .query(
          "SELECT run_id FROM system_automation_run_refs WHERE table_name = '' ORDER BY run_id"
        )
        .all()
    ).toEqual([{ run_id: 'before-1' }, { run_id: 'before-2' }])
    sqlite.close()
  })

  test('the PostgreSQL migration marks them the same way', () => {
    const migration = readFileSync(
      new URL('../../../drizzle/20261004202526_curious_jackpot/migration.sql', import.meta.url),
      'utf8'
    )
    expect(migration).toContain(
      `INSERT INTO "system"."automation_run_refs" ("run_id", "table_name", "record_id") SELECT "id", '', '' FROM "system"."automation_runs";`
    )
  })
})
