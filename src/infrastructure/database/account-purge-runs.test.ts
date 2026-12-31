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
import {
  cascadingChildren,
  collectErasedRecords,
  scrubRunsReading,
  userFieldNames,
} from './account-purge-runs'
import type { PortableTx } from '@/infrastructure/database/drizzle/db'

const tables = [
  {
    name: 'cases',
    fields: [
      { name: 'assignee', type: 'user' },
      { name: 'watcher', type: 'user' },
      { name: 'title', type: 'single-line-text' },
    ],
  },
  { name: 'briefs', fields: [{ name: 'summary', type: 'single-line-text' }] },
  {
    name: 'brief_replies',
    fields: [
      {
        name: 'brief',
        type: 'relationship',
        relatedTable: 'briefs',
        relationType: 'many-to-one',
        onDelete: 'cascade',
      },
    ],
  },
  {
    name: 'brief_notes',
    fields: [{ name: 'brief', type: 'relationship', relatedTable: 'briefs', onDelete: 'set-null' }],
  },
]

describe('userFieldNames', () => {
  test('names the user fields of a table: who its records name', () => {
    expect(userFieldNames(tables, 'cases')).toEqual(['assignee', 'watcher'])
    expect(userFieldNames(tables, 'briefs')).toEqual([])
  })

  test('leaves out a user field holding several people: a list is read apart', () => {
    const crewed = [
      {
        name: 'shifts',
        fields: [
          { name: 'crew', type: 'user', allowMultiple: true },
          { name: 'lead', type: 'user' },
        ],
      },
    ]
    expect(userFieldNames(crewed, 'shifts')).toEqual(['lead'])
  })
})

describe('cascadingChildren', () => {
  test('names the tables the config deletes with a table, and only those', () => {
    expect(cascadingChildren(tables, 'briefs')).toEqual([
      { table: 'brief_replies', column: 'brief' },
    ])
    expect(cascadingChildren(tables, 'cases')).toEqual([])
  })
})

describe('the run scrub over a table keyed by several fields', () => {
  test('a run that read the whole table holding her row is scrubbed; one that read another is not', async () => {
    const client = new SqliteDatabase(':memory:')
    const orm = drizzle({ client })
    migrate(orm, { migrationsFolder: join(import.meta.dir, '../../../drizzle/sqlite') })
    client.run(`CREATE TABLE rosters (member TEXT, slot TEXT, PRIMARY KEY (member, slot))`)
    client.run(`CREATE TABLE badges (holder TEXT, kind TEXT, PRIMARY KEY (holder, kind))`)
    client.run(`INSERT INTO rosters VALUES ('user-mia', 'monday'), ('user-ines', 'friday')`)
    client.run(`INSERT INTO badges VALUES ('user-ines', 'first-aid')`)
    client.run(
      `INSERT INTO system_automation_runs (id, automation_id, status, created_at) VALUES
         ('run-rosters', 'a1', 'completed', 0), ('run-badges', 'a1', 'completed', 0)`
    )
    client.run(
      `INSERT INTO system_automation_run_refs (run_id, table_name, record_id) VALUES
         ('run-rosters', 'rosters', '*'), ('run-badges', 'badges', '*')`
    )
    const on = { tx: orm as unknown as PortableTx, dialect: dialectOf('sqlite') }
    const reach = [
      { name: 'rosters', createdByColumns: ['member'], namingColumns: [], cascadedBy: [] },
      { name: 'badges', createdByColumns: [], namingColumns: ['holder'], cascadedBy: [] },
    ]

    const records = await collectErasedRecords(on, 'user-mia', reach)

    expect([...records.keys()]).toEqual(['rosters'])
    expect([...(records.get('rosters') ?? [])]).toEqual([])
    expect(await scrubRunsReading(on, records)).toBe(1)
  })

  test('a table that lists her only in a several-person field keeps its whole-table runs in the scrub', async () => {
    const client = new SqliteDatabase(':memory:')
    const orm = drizzle({ client })
    migrate(orm, { migrationsFolder: join(import.meta.dir, '../../../drizzle/sqlite') })
    client.run(`CREATE TABLE crews (slot TEXT, site TEXT, crew TEXT, PRIMARY KEY (slot, site))`)
    client.run(`INSERT INTO crews VALUES ('monday', 'harbour', '["user-ines","user-mia"]')`)
    client.run(
      `INSERT INTO system_automation_runs (id, automation_id, status, created_at)
       VALUES ('run-crews', 'a1', 'completed', 0)`
    )
    client.run(
      `INSERT INTO system_automation_run_refs (run_id, table_name, record_id)
       VALUES ('run-crews', 'crews', '*')`
    )
    const on = { tx: orm as unknown as PortableTx, dialect: dialectOf('sqlite') }
    const reach = [
      {
        name: 'crews',
        createdByColumns: [],
        namingColumns: [],
        listColumns: ['crew'],
        cascadedBy: [],
      },
    ]

    const records = await collectErasedRecords(on, 'user-mia', reach)

    expect([...records.keys()]).toEqual(['crews'])
    expect(await scrubRunsReading(on, records)).toBe(1)
  })
})
