/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Database as BunSqlite } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { sqliteTransactionLike } from '../sql/dialect-ddl'
import { oweDroppedTablesFiles } from './dropped-table-files'
import type { Table } from '@/domain/models/app/tables'

const campaigns = {
  id: 1,
  name: 'campaigns',
  fields: [
    { id: 1, name: 'code', type: 'single-line-text' },
    { id: 2, name: 'brief', type: 'single-attachment' },
  ],
} as unknown as Table

/** The schema the last migration stored: the archive was declared then, with a file and a signature. */
const previousSchema = {
  tables: [
    campaigns,
    {
      id: 2,
      name: 'campaigns_archive',
      fields: [
        { id: 1, name: 'code', type: 'single-line-text' },
        { id: 2, name: 'brief', type: 'single-attachment' },
        { id: 3, name: 'appendices', type: 'multiple-attachments' },
        { id: 4, name: 'approval', type: 'signature' },
      ],
    },
  ],
}

/**
 * A SQLite database with the catalog, the owed ledger, the declared
 * `campaigns` and the dropped `campaigns_archive`, whose name extends the
 * declared one's on purpose: a file is matched exactly, never by a prefix.
 */
const database = () => {
  const client = new BunSqlite(':memory:')
  client.run(
    'CREATE TABLE system_file_storage_metadata (key TEXT PRIMARY KEY, storage_provider TEXT NOT NULL, store TEXT, table_name TEXT, organization_id TEXT)'
  )
  client.run(
    'CREATE TABLE system_owed_object_deletes (store TEXT NOT NULL, key TEXT NOT NULL, token TEXT NOT NULL, created_at INTEGER NOT NULL, not_before INTEGER, organization_id TEXT, PRIMARY KEY (store, key))'
  )
  client.run('CREATE TABLE campaigns (id INTEGER PRIMARY KEY, code TEXT, brief TEXT)')
  client.run(
    'CREATE TABLE campaigns_archive (id INTEGER PRIMARY KEY, code TEXT, brief TEXT, appendices TEXT, approval TEXT)'
  )
  // No upload fills `table_name`: the catalog cannot say which table holds a file.
  for (const [key, provider] of [
    ['live.pdf', 'local'],
    ['autumn.pdf', 'local'],
    ['winter.pdf', 'local'],
    ['winter.pdf.bak', 'local'],
    ['annex.pdf', 'bytea'],
    ['signed.png', 'local'],
  ]) {
    client.run('INSERT INTO system_file_storage_metadata VALUES (?, ?, ?, NULL, NULL)', [
      key ?? '',
      provider ?? '',
      'local:folder-1',
    ])
  }
  client.run(
    "INSERT INTO campaigns (code, brief) VALUES ('SPRING-2027', 'live.pdf'), ('RERUN', 'autumn.pdf'), ('NOTE', 'winter.pdf.bak')"
  )
  client.run(
    `INSERT INTO campaigns_archive (code, brief, appendices, approval) VALUES
       ('AUTUMN-2024', 'autumn.pdf', NULL, NULL),
       ('WINTER-2024', '{"url":"/api/buckets/documents/files/winter.pdf"}', '["annex.pdf"]', '{"image":"signed.png"}')`
  )
  return client
}

const owe = (client: BunSqlite, dropped: readonly string[], stored = previousSchema) =>
  Effect.runPromise(
    oweDroppedTablesFiles(
      sqliteTransactionLike(client),
      [campaigns],
      dropped.map((table) => ({ table, engineManaged: false })),
      stored
    )
  )

const catalogued = (client: BunSqlite) =>
  client
    .query('SELECT key FROM system_file_storage_metadata ORDER BY key')
    .all()
    .map((row) => (row as { key: string }).key)

describe('oweDroppedTablesFiles', () => {
  test('removes every file the dropped cells hold, attachments, lists and signatures alike, and owes the bytes kept outside the database', async () => {
    const client = database()
    const owed = await owe(client, ['campaigns_archive'])
    expect([...owed].sort()).toEqual(['signed.png', 'winter.pdf'])
    expect(catalogued(client)).toEqual(['autumn.pdf', 'live.pdf', 'winter.pdf.bak'])
    expect(client.query('SELECT key FROM system_owed_object_deletes ORDER BY key').all()).toEqual([
      { key: 'signed.png' },
      { key: 'winter.pdf' },
    ])
  })

  test('owes each file for the organisation it was of, and keeps the one an entry already names', async () => {
    const client = database()
    client.run(
      "UPDATE system_file_storage_metadata SET organization_id = 'org-a' WHERE key = 'signed.png'"
    )
    client.run(
      "INSERT INTO system_owed_object_deletes VALUES ('local:folder-1', 'winter.pdf', 'earlier', 1, NULL, 'org-b')"
    )
    await owe(client, ['campaigns_archive'])
    expect(
      client.query('SELECT key, organization_id FROM system_owed_object_deletes ORDER BY key').all()
    ).toEqual([
      { key: 'signed.png', organization_id: 'org-a' },
      { key: 'winter.pdf', organization_id: 'org-b' },
    ])
  })

  test('keeps a file a declared table holds exactly, and never one that merely contains its key', async () => {
    const client = database()
    await owe(client, ['campaigns_archive'])
    // autumn.pdf is reused by a live campaign; winter.pdf.bak, held by a live
    // campaign, contains the dropped winter.pdf and does not keep it.
    expect(catalogued(client)).toContain('autumn.pdf')
    expect(catalogued(client)).not.toContain('winter.pdf')
  })

  test('touches nothing when no dropped table had a file field, or none is known', async () => {
    const client = database()
    expect(await owe(client, ['old_imports'])).toEqual([])
    expect(await owe(client, [])).toEqual([])
    expect(await owe(client, ['campaigns_archive'], { tables: [] })).toEqual([])
    expect(catalogued(client)).toHaveLength(6)
    expect(client.query('SELECT COUNT(*) AS n FROM system_owed_object_deletes').get()).toEqual({
      n: 0,
    })
  })
})
