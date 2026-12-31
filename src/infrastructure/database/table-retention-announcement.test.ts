/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Database as SqliteDatabase } from 'bun:sqlite'
import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import { Effect } from 'effect'
import { WriteGenerations } from '@/application/ports/services/write-context'
import { scopeChangeToReader } from '@/domain/models/app/tables/realtime-row-scope-service'
import { addChannelListener } from '@/infrastructure/realtime/channel-manager'
import { installRealtimeHub } from '@/infrastructure/realtime/current-realtime-hub'
import { makeRealtimeHubState } from '@/infrastructure/realtime/realtime-hub-live'
import { tableChannel } from '@/infrastructure/realtime/record-change-publisher'
import { WriteGenerationsLive } from '@/infrastructure/server/cache/write-generations'
import { dialectOf, type DatabaseService } from './drizzle/layer'
import { makeSerializedSqliteClient } from './drizzle/sqlite-serialized-client'
import { purgeExpiredTableRows } from './table-retention'
import type { PortableDb } from './drizzle/db'
import type { App } from '@/domain/models/app'

const NOW = new Date('2026-11-12T12:00:00Z')

type Event = Readonly<Record<string, unknown>>

/** `budget_lines`, rows older than 30 days deleted; `invoices` links to it. */
const appNamed = (name: string): App =>
  ({
    name,
    tables: [
      {
        id: 1,
        name: 'budget_lines',
        fields: [
          { id: 1, name: 'label', type: 'single-line-text' },
          { id: 2, name: 'created_at', type: 'datetime' },
        ],
        retention: { field: 'created_at', days: 30 },
      },
      {
        id: 2,
        name: 'invoices',
        fields: [{ id: 1, name: 'line', type: 'relationship', relatedTable: 'budget_lines' }],
      },
      { id: 3, name: 'notes', fields: [{ id: 1, name: 'body', type: 'single-line-text' }] },
    ],
  }) as unknown as App

/** A budget of `expired` rows past the window and one inside it, with the sweep's system tables. */
const budgetOf = (expired: number): DatabaseService => {
  const sqlite = new SqliteDatabase(':memory:')
  sqlite.run('CREATE TABLE budget_lines (id INTEGER PRIMARY KEY, label TEXT, created_at TEXT)')
  const insert = sqlite.prepare('INSERT INTO budget_lines VALUES (?, ?, ?)')
  sqlite.transaction(() => {
    Array.from({ length: expired }, (_, index) =>
      insert.run(index + 1, `Secret line ${String(index + 1)}`, '2026-01-05T09:00:00Z')
    )
    insert.run(expired + 1, 'Kept', '2026-11-10T09:00:00Z')
  })()
  sqlite.run(
    'CREATE TABLE system_automation_runs (id TEXT PRIMARY KEY, status TEXT, error TEXT, resume_at INTEGER, resume_cursor TEXT)'
  )
  sqlite.run(
    'CREATE TABLE system_automation_approval_requests (id TEXT, run_id TEXT, status TEXT, record_table TEXT, record_id TEXT, record_lock INTEGER, next_reminder_at INTEGER)'
  )
  sqlite.run(
    'CREATE TABLE system_ai_compute_status (app_id TEXT NOT NULL, table_name TEXT NOT NULL, record_id TEXT NOT NULL, field_name TEXT NOT NULL, status TEXT NOT NULL, attempt INTEGER NOT NULL DEFAULT 0, error TEXT, proposal TEXT, updated_at INTEGER NOT NULL)'
  )
  sqlite.run(
    'CREATE TABLE system_record_translations (app_id TEXT NOT NULL, table_name TEXT NOT NULL, record_id TEXT NOT NULL, field_name TEXT NOT NULL, language TEXT NOT NULL, source_hash TEXT NOT NULL, settings_hash TEXT NOT NULL, value_hash TEXT NOT NULL)'
  )
  sqlite.run(
    'CREATE TABLE system_activity_logs (id TEXT PRIMARY KEY, action TEXT NOT NULL, table_name TEXT NOT NULL, record_id TEXT NOT NULL, changes TEXT)'
  )
  sqlite.run('CREATE TABLE system_ai_tool_calls (id TEXT PRIMARY KEY, input TEXT, output TEXT)')
  sqlite.run(
    'CREATE TABLE system_ai_tool_call_records (call_id TEXT NOT NULL, table_name TEXT NOT NULL, record_id TEXT NOT NULL)'
  )
  sqlite.run(
    'CREATE TABLE system_booking_links (digest TEXT PRIMARY KEY, form_name TEXT NOT NULL, question TEXT NOT NULL, table_name TEXT NOT NULL, record_id TEXT NOT NULL, language TEXT, moves INTEGER NOT NULL DEFAULT 0, starts_at INTEGER NOT NULL, created_at INTEGER NOT NULL)'
  )
  sqlite.run(
    'CREATE TABLE system_record_comments (id TEXT PRIMARY KEY, table_id TEXT NOT NULL, record_id TEXT NOT NULL)'
  )
  sqlite.run(
    'CREATE TABLE system_record_comment_attachments (id TEXT PRIMARY KEY, comment_id TEXT NOT NULL, storage_key TEXT NOT NULL)'
  )
  return {
    client: makeSerializedSqliteClient(sqlite, {
      logQuery: () => undefined,
    }) as unknown as PortableDb,
    dialect: dialectOf('sqlite'),
  }
}

/** A table no test writes: its generation is the one every unwritten table holds. */
const UNWRITTEN = 'never_written_by_any_test'

/** The generation of `table` in `appId`. */
const generationOf = (appId: string, table: string): number =>
  Effect.runSync(
    Effect.gen(function* () {
      const generations = yield* WriteGenerations
      return yield* generations.current(appId, table)
    }).pipe(Effect.provide(WriteGenerationsLive))
  )

/** Sweep `app` quietly, collecting what its `budget_lines` stream receives. */
const sweepListening = async (app: App, database: DatabaseService) => {
  const events: Event[] = []
  const unsubscribe = addChannelListener(tableChannel(app.name, 'budget_lines'), (event) => {
    events.push(event)
  })
  const quiet = [
    spyOn(process.stdout, 'write').mockImplementation((() => true) as never),
    spyOn(process.stderr, 'write').mockImplementation((() => true) as never),
  ]
  try {
    const swept = await purgeExpiredTableRows(database, app, NOW)
    return { swept, events }
  } finally {
    quiet.forEach((spy) => spy.mockRestore())
    unsubscribe()
  }
}

/** A reader whose row rule lets her see record 1 only. */
const readsOnlyTheFirst = (row: Event): boolean => String(row['id']) === '1'

const hub: { uninstall: () => void } = { uninstall: () => undefined }

beforeEach(() => {
  hub.uninstall = installRealtimeHub(makeRealtimeHubState())
})

afterEach(() => {
  hub.uninstall()
})

describe('purgeExpiredTableRows announces what it removes', () => {
  test('a few rows: one delete event each, after the generation moved', async () => {
    const app = appNamed('retention-few')
    const { swept, events } = await sweepListening(app, budgetOf(3))
    expect(swept).toEqual({ budget_lines: 3 })
    expect(events.map((event) => [event['event'], event['recordId']])).toEqual([
      ['delete', '1'],
      ['delete', '2'],
      ['delete', '3'],
    ])
    // One batch, one write: the table moved, the table linking to it with it, the others not.
    const unwritten = generationOf(app.name, UNWRITTEN)
    expect(generationOf(app.name, 'budget_lines')).toBeGreaterThan(unwritten)
    expect(generationOf(app.name, 'invoices')).toBe(generationOf(app.name, 'budget_lines'))
    expect(generationOf(app.name, 'notes')).toBe(unwritten)
    // What a reader receives names the id and nothing the row held (S5).
    const delivered = events.map((event) => scopeChangeToReader(event, undefined))
    expect(delivered.every((event) => event?.['oldRecord'] === undefined)).toBe(true)
    expect(JSON.stringify(delivered)).not.toContain('Secret line')
  })

  test('a thousand rows: one resync notice per batch, never a row event each', async () => {
    const app = appNamed('retention-bulk')
    const { swept, events } = await sweepListening(app, budgetOf(1000))
    expect(swept).toEqual({ budget_lines: 1000 })
    // Two batches of 500, each over the per-write threshold: two notices, no row event.
    expect(events.map((event) => event['type'])).toEqual(['resync', 'resync'])
    // Each notice holds only its own batch's rows, for the read rules to be judged on.
    const carried = events.map((event) => (event['rows'] as readonly unknown[]).length)
    expect(carried).toEqual([500, 500])
    expect(generationOf(app.name, 'budget_lines')).toBeGreaterThan(
      generationOf(app.name, UNWRITTEN)
    )
    // A reader receives the notice without any row in it.
    const delivered = events.map((event) => scopeChangeToReader(event, undefined))
    expect(JSON.stringify(delivered)).not.toContain('Secret line')
    expect(delivered.every((event) => event?.['rows'] === undefined)).toBe(true)
  })

  test('a row rule hides a removed row from a reader who never saw it', async () => {
    const app = appNamed('retention-rule')
    const { events } = await sweepListening(app, budgetOf(2))
    expect(
      events.flatMap((event) => {
        const scoped = scopeChangeToReader(event, readsOnlyTheFirst)
        return scoped === undefined ? [] : [scoped['recordId']]
      })
    ).toEqual(['1'])
  })

  test('a sweep that removes nothing announces nothing and moves no generation', async () => {
    const app = appNamed('retention-none')
    const { events } = await sweepListening(app, budgetOf(0))
    expect(events).toEqual([])
    expect(generationOf(app.name, 'budget_lines')).toBe(generationOf(app.name, UNWRITTEN))
  })
})
