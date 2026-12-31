/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Database } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { appIndexesUnderEngineNames, releaseEngineIndexNames } from './engine-index-name-release'

const ENGINE_NAME = 'inbound_emails_automation_message_key'

/** The engine migration that takes the name, as `drizzle/sqlite/` writes it. */
const ENGINE_INDEX = `CREATE UNIQUE INDEX \`${ENGINE_NAME}\` ON \`system_inbound_emails\` (\`automation_name\`,\`message_id\`)`

/** A database an earlier version left: the app's live-rows index under the old derived name. */
const upgradedDatabase = (): Database => {
  const db = new Database(':memory:')
  db.run(
    'CREATE TABLE inbound_emails (id INTEGER PRIMARY KEY, automation_message TEXT, deleted_at TEXT)'
  )
  db.run(
    `CREATE UNIQUE INDEX IF NOT EXISTS ${ENGINE_NAME} ON inbound_emails (automation_message) WHERE deleted_at IS NULL`
  )
  db.run('CREATE TABLE guests (id INTEGER PRIMARY KEY, email TEXT, deleted_at TEXT)')
  db.run('CREATE UNIQUE INDEX guests_email_key ON guests (email) WHERE deleted_at IS NULL')
  db.run('CREATE TABLE system_inbound_emails (automation_name TEXT, message_id TEXT)')
  return db
}

const indexNames = (db: Database): readonly string[] =>
  (db.query(`SELECT name FROM sqlite_master WHERE type = 'index'`).all() as { name: string }[])
    .map((row) => row.name)
    .toSorted()

describe('releaseEngineIndexNames', () => {
  test('drops the app index holding the engine name, so the engine migration can create it', () => {
    const db = upgradedDatabase()
    // Positive control: the engine migration fails while the app holds the name.
    expect(() => db.run(ENGINE_INDEX)).toThrow(/already exists/)
    expect(releaseEngineIndexNames(db)).toEqual([ENGINE_NAME])
    expect(() => db.run(ENGINE_INDEX)).not.toThrow()
    // The app's other index is left as it stands.
    expect(indexNames(db)).toEqual(['guests_email_key', ENGINE_NAME])
  })

  test("never drops the engine's own index of that name, so a later start changes nothing", () => {
    const db = upgradedDatabase()
    releaseEngineIndexNames(db)
    db.run(ENGINE_INDEX)
    expect(releaseEngineIndexNames(db)).toEqual([])
    expect(indexNames(db)).toContain(ENGINE_NAME)
  })
})

/** One `sqlite_master` row of the app's derived index, with `overrides`. */
const row = (overrides: Readonly<Record<string, unknown>>) => ({
  name: ENGINE_NAME,
  tbl: 'inbound_emails',
  col: 'automation_message',
  sql: `CREATE UNIQUE INDEX ${ENGINE_NAME} ON inbound_emails (automation_message) WHERE deleted_at IS NULL`,
  ...overrides,
})

describe('appIndexesUnderEngineNames', () => {
  test('reads the derived live-rows index under an engine name', () => {
    expect(appIndexesUnderEngineNames([row({})])).toEqual([ENGINE_NAME])
  })

  test('leaves an index named by its author, one without WHERE, or one under a name of its own', () => {
    expect(
      appIndexesUnderEngineNames([
        row({ col: 'other_column' }),
        row({ sql: `CREATE UNIQUE INDEX ${ENGINE_NAME} ON inbound_emails (automation_message)` }),
        row({ name: 'guests_email_key', tbl: 'guests', col: 'email' }),
        row({ sql: null }),
      ])
    ).toEqual([])
  })
})
