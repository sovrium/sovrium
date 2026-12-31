/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The migration that lists the records of each MCP tool call clears, ONCE,
 * the arguments and answers of the calls logged before it: no later delete for
 * good could find them. Once is the migrator's own guarantee (the journal of
 * applied migrations): a later start, or a later `sovrium migrate`, never runs
 * it again, so a call logged after the upgrade keeps its values. Pinned here
 * on SQLite by running the migrator three times; the PostgreSQL upgrade is the
 * migrate command's spec.
 */

import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Database as BunSqlite } from 'bun:sqlite'
import { afterAll, describe, expect, test } from 'bun:test'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import { migrate } from 'drizzle-orm/bun-sqlite/migrator'

const ROOT = join(import.meta.dir, '..', '..', '..', '..')
const PG_MIGRATION = 'drizzle/20261212080433_ai_tool_call_records'
const SQLITE_MIGRATION = '20261212080441_ai_tool_call_records'
const SQLITE_FOLDER = join(ROOT, 'drizzle/sqlite')

/** A migration's statements, comment lines dropped, in the order the migrator runs them. */
const statementsOf = (folder: string): readonly string[] =>
  readFileSync(join(folder, 'migration.sql'), 'utf8')
    .split('--> statement-breakpoint')
    .map((statement) =>
      statement
        .split('\n')
        .filter((line) => !line.trimStart().startsWith('--'))
        .join('\n')
        .trim()
    )
    .filter((statement) => statement.length > 0)

describe.each([
  ['PostgreSQL', join(ROOT, PG_MIGRATION)],
  ['SQLite', join(SQLITE_FOLDER, SQLITE_MIGRATION)],
])('%s tool-call records migration', (_dialect, folder) => {
  test('ends with one set-based statement clearing the values of every call that holds any', () => {
    const last = statementsOf(folder).at(-1) ?? ''
    expect(last).toMatch(/^UPDATE (?:"system"\."ai_tool_calls"|`system_ai_tool_calls`) SET/)
    expect(last).toMatch(/[`"]input[`"] = NULL, [`"]output[`"] = NULL/)
    expect(last).toMatch(/WHERE [`"]input[`"] IS NOT NULL OR [`"]output[`"] IS NOT NULL;$/)
  })
})

/** Log one call holding a contact's values, as the server would. */
const logCall = (db: BunSqlite, id: string) =>
  db
    .query(
      `INSERT INTO system_ai_tool_calls (id, tool_name, caller_type, caller_id, caller_role, input, output, latency_ms, transport, created_at)
       VALUES (?, 'crm_contacts_read', 'api-key', 'admin-ines', 'admin', '{"id":"7"}', '{"full_name":"Lena Brandt"}', 12, 'streamable-http', 1765000000000)`
    )
    .run(id)

/** One call's tool, caller and kept values. */
const call = (db: BunSqlite, id: string) =>
  db
    .query('SELECT tool_name, caller_id, input, output FROM system_ai_tool_calls WHERE id = ?')
    .get(id)

describe('SQLite upgrade clears the calls logged before it, once', () => {
  const before = mkdtempSync(join(tmpdir(), 'sovrium-before-trail-records-'))
  readdirSync(SQLITE_FOLDER, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name < SQLITE_MIGRATION)
    .forEach((entry) =>
      cpSync(join(SQLITE_FOLDER, entry.name), join(before, entry.name), { recursive: true })
    )
  afterAll(() => rmSync(before, { recursive: true, force: true }))

  test('a call from before is cleared; a call from after survives every later run', () => {
    const db = new BunSqlite(':memory:')
    migrate(drizzle({ client: db }), { migrationsFolder: before })
    logCall(db, 'call-before')

    migrate(drizzle({ client: db }), { migrationsFolder: SQLITE_FOLDER })
    expect(call(db, 'call-before')).toEqual({
      tool_name: 'crm_contacts_read',
      caller_id: 'admin-ines',
      input: null,
      output: null,
    })

    logCall(db, 'call-after')
    migrate(drizzle({ client: db }), { migrationsFolder: SQLITE_FOLDER })
    expect(call(db, 'call-after')).toEqual({
      tool_name: 'crm_contacts_read',
      caller_id: 'admin-ines',
      input: '{"id":"7"}',
      output: '{"full_name":"Lena Brandt"}',
    })
  })
})
