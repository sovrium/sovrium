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
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { getDb, resetDbCache } from '@/infrastructure/database/drizzle/db-bun'
import { dialectOf, type DatabaseService } from '@/infrastructure/database/drizzle/layer'
import { runMigrations } from '@/infrastructure/database/drizzle/migrate'
import { purgeExpiredToolCalls, purgeInSlices } from './ai-tool-call-retention'

/** The SQLite database the purge runs on, built from the temp file `DATABASE_URL` names. */
const database = (): DatabaseService => ({ client: getDb(), dialect: dialectOf('sqlite') })

describe('purgeInSlices', () => {
  test('runs slice after slice until one comes back short, and answers the total', async () => {
    const remaining = { rows: 7 }
    const slices: number[] = []
    const total = await purgeInSlices(async (limit) => {
      const deleted = Math.min(limit, remaining.rows)
      remaining.rows -= deleted
      slices.push(deleted)
      return deleted
    }, 3)
    expect(slices).toEqual([3, 3, 1])
    expect(total).toBe(7)
  })

  test('a count that is a multiple of the slice ends on an empty slice', async () => {
    const remaining = { rows: 6 }
    const slices: number[] = []
    await purgeInSlices(async (limit) => {
      const deleted = Math.min(limit, remaining.rows)
      remaining.rows -= deleted
      slices.push(deleted)
      return deleted
    }, 3)
    expect(slices).toEqual([3, 3, 0])
  })
})

/** The one-year trail purge on SQLite: oldest first, a slice at a time, the young rows kept. */
describe('purgeExpiredToolCalls', () => {
  let tempDir = ''
  let dbPath = ''
  let priorDatabaseUrl: string | undefined
  const now = new Date('2026-12-12T08:00:00Z')
  const day = 86_400_000

  /** One logged call `daysAgo` days before `now`, listing one record. */
  const logCall = (client: Database, id: string, daysAgo: number) => {
    client
      .query(
        `INSERT INTO system_ai_tool_calls
           (id, created_at, tool_name, caller_type, caller_id, caller_role, input, output, latency_ms, transport)
         VALUES (?, ?, 'crm_contacts_read', 'token', 'admin-ines', 'admin', '{}', '{}', 4, 'streamable-http')`
      )
      .run(id, now.getTime() - daysAgo * day)
    client.query(`INSERT INTO system_ai_tool_call_records VALUES (?, 'contacts', '1')`).run(id)
  }

  beforeAll(async () => {
    priorDatabaseUrl = process.env['DATABASE_URL']
    tempDir = mkdtempSync(join(tmpdir(), 'sovrium-trail-retention-'))
    dbPath = join(tempDir, 'app.db')
    process.env['DATABASE_URL'] = `file:${dbPath}`
    resetDbCache()
    await Effect.runPromise(runMigrations({ dialect: 'sqlite', path: dbPath }))
  })

  afterAll(() => {
    if (priorDatabaseUrl === undefined) delete process.env['DATABASE_URL']
    else process.env['DATABASE_URL'] = priorDatabaseUrl
    resetDbCache()
    rmSync(tempDir, { recursive: true, force: true })
  })

  test('deletes every call older than a year, in slices, with the records each listed, and keeps the younger ones', async () => {
    const client = new Database(dbPath)
    for (const [id, daysAgo] of [
      ['old-1', 800],
      ['old-2', 700],
      ['old-3', 600],
      ['old-4', 500],
      ['old-5', 400],
      ['young', 30],
    ] as const) {
      logCall(client, id, daysAgo)
    }
    client.close()

    expect(await purgeExpiredToolCalls(database(), now, 'UTC', 2)).toBe(5)

    const left = new Database(dbPath)
    expect(left.query('SELECT id FROM system_ai_tool_calls').all()).toEqual([{ id: 'young' }])
    expect(left.query('SELECT call_id FROM system_ai_tool_call_records').all()).toEqual([
      { call_id: 'young' },
    ])
    left.close()
  })
})
