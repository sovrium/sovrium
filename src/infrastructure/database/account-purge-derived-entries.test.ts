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
import { dialectOf } from '@/infrastructure/database/drizzle/layer'
import { forgetDerivedEntriesOf } from './account-purge-derived-entries'
import type { PortableTx } from '@/infrastructure/database/drizzle/db'

/** A migrated SQLite database holding two notes, one per author, each indexed by both stores. */
const indexedDesk = () => {
  const client = new SqliteDatabase(':memory:')
  const orm = drizzle({ client })
  migrate(orm, { migrationsFolder: join(import.meta.dir, '../../../drizzle/sqlite') })
  client.run(`CREATE TABLE notes (id INTEGER PRIMARY KEY, body TEXT)`)
  client.run(`INSERT INTO notes VALUES (1, 'Mia home phone'), (2, 'Noah callback')`)
  for (const id of ['1', '2']) {
    client.run(
      `INSERT INTO system__admin_search_index (type, entity_id, title, href, updated_at)
       VALUES ('record', 'notes:${id}', 'note ${id}', '/_admin/records/notes?record=${id}', 0)`
    )
    client.run(
      `INSERT INTO system_ai_embeddings (id, source_type, source_id, agent_name, source_ref, content, created_at)
       VALUES ('chunk-${id}', 'table', 'table-agent:support-agent:notes:${id}', 'support-agent',
               'table:notes:${id}:0', 'note ${id}', 0)`
    )
  }
  for (const id of ['1', '2']) {
    client.run(
      `INSERT INTO system_ai_compute_status (app_id, table_name, record_id, field_name, status, proposal, updated_at)
       VALUES ('desk', 'notes', '${id}', 'summary', 'proposed', 'summary of note ${id}', 0)`
    )
    client.run(
      `INSERT INTO system_record_translations (table_name, record_id, field_name, language, source_hash, settings_hash, value_hash)
       VALUES ('notes', '${id}', 'body', 'fr', 's${id}', 'k', 'v${id}')`
    )
  }
  // Another app's status of the same record id is not this app's to remove.
  client.run(
    `INSERT INTO system_ai_compute_status (app_id, table_name, record_id, field_name, status, updated_at)
     VALUES ('other-app', 'notes', '1', 'summary', 'refined', 0)`
  )
  // A document's chunk and a user's search entry are no record's: never touched here.
  client.run(
    `INSERT INTO system_ai_embeddings (id, source_type, source_id, agent_name, content, created_at)
     VALUES ('doc-1', 'document', 'notes:1', 'support-agent', 'handbook', 0)`
  )
  client.run(
    `INSERT INTO system__admin_search_index (type, entity_id, title, href, updated_at)
     VALUES ('user', 'notes:1', 'someone', '/_admin/users', 0)`
  )
  const on = { tx: orm as unknown as PortableTx, dialect: dialectOf('sqlite') }
  const ids = (query: string) =>
    client
      .query(query)
      .all()
      .map((row) => String((row as { id: unknown }).id))
  return { client, on, ids }
}

describe('forgetDerivedEntriesOf', () => {
  test('removes the search and AI-index entries of a record the erasure removed', async () => {
    const { client, on, ids } = indexedDesk()
    // The erasure removed Mia's note; Noah's stays.
    client.run(`DELETE FROM notes WHERE id = 1`)

    await forgetDerivedEntriesOf(
      on,
      new Map([['notes', new Set(['1'])]]),
      [{ name: 'notes' }],
      'desk'
    )

    expect(
      ids(`SELECT entity_id AS id FROM system__admin_search_index ORDER BY type, entity_id`)
    ).toEqual(['notes:2', 'notes:1'])
    expect(
      ids(`SELECT entity_id AS id FROM system__admin_search_index WHERE type = 'record'`)
    ).toEqual(['notes:2'])
    expect(ids(`SELECT id FROM system_ai_embeddings ORDER BY id`)).toEqual(['chunk-2', 'doc-1'])
  })

  test('removes the AI-field statuses and translation memory of a record the erasure removed', async () => {
    const { client, on, ids } = indexedDesk()
    client.run(`DELETE FROM notes WHERE id = 1`)

    await forgetDerivedEntriesOf(
      on,
      new Map([['notes', new Set(['1'])]]),
      [{ name: 'notes' }],
      'desk'
    )

    expect(
      ids(
        `SELECT app_id || ':' || record_id AS id FROM system_ai_compute_status ORDER BY app_id, record_id`
      )
    ).toEqual(['desk:2', 'other-app:1'])
    expect(
      ids(`SELECT record_id AS id FROM system_record_translations ORDER BY record_id`)
    ).toEqual(['2'])
  })

  test('keeps the entries of a record the erasure reached and left in place', async () => {
    const { on, ids } = indexedDesk()

    // The note named her but stays: its text can still be found.
    await forgetDerivedEntriesOf(
      on,
      new Map([['notes', new Set(['1'])]]),
      [{ name: 'notes' }],
      'desk'
    )

    expect(
      ids(`SELECT entity_id AS id FROM system__admin_search_index WHERE type = 'record'`)
    ).toEqual(['notes:1', 'notes:2'])
    expect(ids(`SELECT id FROM system_ai_embeddings ORDER BY id`)).toEqual([
      'chunk-1',
      'chunk-2',
      'doc-1',
    ])
  })

  test('touches nothing for a table the app does not declare, or a table it reached as a whole', async () => {
    const { on, ids } = indexedDesk()

    await forgetDerivedEntriesOf(
      on,
      new Map([['notes', new Set<string>()]]),
      [{ name: 'notes' }],
      'desk'
    )
    await forgetDerivedEntriesOf(
      on,
      new Map([['notes', new Set(['1'])]]),
      [{ name: 'briefs' }],
      'desk'
    )

    expect(ids(`SELECT id FROM system_ai_embeddings ORDER BY id`)).toEqual([
      'chunk-1',
      'chunk-2',
      'doc-1',
    ])
  })
})
